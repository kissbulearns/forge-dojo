import { spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import type { DojoConfig } from './config';
import { Store } from './store';

export type Role = 'learner' | 'admin';

export interface Profile {
  /** File- and URL-safe id: "corp.jdoe" or "local.anna". */
  id: string;
  /** What the person typed: CORP\jdoe, or a local name. */
  login: string;
  displayName: string;
  email?: string;
  role: Role;
  disabled?: boolean;
  /** Personal daily token cap; overrides the default. */
  dailyTokens?: number;
  /** Optional tracks the learner chose. Undefined until they have chosen (first sign-in). */
  tracks?: string[];
  createdAt: string;
  lastSeen?: string;
  local?: { salt: string; hash: string };
}

export interface Session {
  id: string;
  user: string;
  csrf: string;
  expiresAt: number;
}

const scrypt = (password: string, salt: string): string =>
  crypto.scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');

export const profileId = (domain: string, user: string): string => `${domain}.${user}`.toLowerCase().replace(/[^a-z0-9._-]/g, '_');

/** Validates DOMAIN\user and its password against Active Directory. The password goes over standard input only. */
const PS_VERIFY = `
$ErrorActionPreference = 'Stop'
$raw = [Console]::In.ReadToEnd()
$in = $raw | ConvertFrom-Json
Add-Type -AssemblyName System.DirectoryServices.AccountManagement
$ct = [System.DirectoryServices.AccountManagement.ContextType]::Domain
$ctx = New-Object System.DirectoryServices.AccountManagement.PrincipalContext($ct, $in.domain)
$ok = $ctx.ValidateCredentials($in.user, $in.password, [System.DirectoryServices.AccountManagement.ContextOptions]::Negotiate)
$out = @{ ok = [bool]$ok }
if ($ok) {
  $u = [System.DirectoryServices.AccountManagement.UserPrincipal]::FindByIdentity($ctx, [System.DirectoryServices.AccountManagement.IdentityType]::SamAccountName, $in.user)
  if ($u) { $out.displayName = $u.DisplayName; $out.email = $u.EmailAddress; $out.enabled = $u.Enabled }
}
$out | ConvertTo-Json -Compress
`;

export type WindowsVerifier = (domain: string, user: string, password: string) => Promise<{ ok: boolean; displayName?: string; email?: string; enabled?: boolean | null }>;

export const verifyWindows: WindowsVerifier = (domain, user, password) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Windows sign-in only works when the server runs on Windows. Use auth.mode "local" elsewhere.'));
    const encoded = Buffer.from(PS_VERIFY, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill(), 20_000);
    child.stdout.on('data', (b: Buffer) => (out += b.toString('utf8')));
    child.stderr.on('data', (b: Buffer) => (err += b.toString('utf8')));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Could not start PowerShell: ${e.message}`));
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(out.trim().split(/\r?\n/).pop() || '{}'));
      } catch {
        reject(new Error(`The domain could not be reached to check the password. ${err.split(/\r?\n/).find((l) => l.trim()) ?? ''}`.trim().slice(0, 300)));
      }
    });
    child.stdin.end(JSON.stringify({ domain, user, password }));
  });

export class Auth {
  private readonly sessions = new Map<string, Session>();
  private readonly failures = new Map<string, { count: number; until: number }>();
  readonly setupToken = process.env.FORGE_DOJO_SETUP_TOKEN || crypto.randomBytes(9).toString('base64url');

  constructor(
    private readonly store: Store,
    private readonly cfg: DojoConfig,
    private readonly verifier: WindowsVerifier = verifyWindows,
  ) {}

  all(): Profile[] {
    return this.store.readJson<Profile[]>('users.json', []);
  }

  get(id: string): Profile | undefined {
    return this.all().find((p) => p.id === id);
  }

  save(p: Profile): void {
    this.store.writeJson('users.json', [...this.all().filter((x) => x.id !== p.id), p]);
  }

  /** Local mode with no administrator yet: the first account is made with the setup token. */
  needsSetup(): boolean {
    return this.cfg.auth.mode === 'local' && !this.all().some((p) => p.role === 'admin' && p.local);
  }

  private isConfiguredAdmin(login: string): boolean {
    return this.cfg.auth.admins.some((a) => a.toLowerCase() === login.toLowerCase());
  }

  createLocal(name: string, displayName: string, email: string | undefined, password: string, role: Role): Profile {
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(name)) throw new Error('User names are 2–40 letters, digits, dots, dashes or underscores.');
    if (typeof password !== 'string' || password.length < 10) throw new Error('The password must be at least 10 characters.');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('That e-mail address does not look right.');
    const id = profileId('local', name);
    const existing = this.get(id);
    const salt = crypto.randomBytes(16).toString('hex');
    const p: Profile = {
      id,
      login: name,
      displayName: displayName?.trim().slice(0, 80) || name,
      email: email || existing?.email,
      role,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      local: { salt, hash: scrypt(password, salt) },
    };
    this.save(p);
    return p;
  }

  private locked(keys: string[]): number {
    const t = Date.now();
    for (const k of keys) {
      const f = this.failures.get(k);
      if (f && f.until > t) return Math.ceil((f.until - t) / 1000);
    }
    return 0;
  }

  private fail(keys: string[]): void {
    const t = Date.now();
    for (const k of keys) {
      const f = this.failures.get(k) ?? { count: 0, until: 0 };
      f.count++;
      if (f.count >= 5) f.until = t + Math.min(15 * 60_000, 30_000 * 2 ** (f.count - 5));
      this.failures.set(k, f);
    }
  }

  async login(loginRaw: string, password: string, address: string): Promise<{ session?: Session; profile?: Profile; error?: string }> {
    const login = String(loginRaw ?? '').trim();
    const keys = [`u:${login.toLowerCase()}`, `a:${address}`];
    const wait = this.locked(keys);
    if (wait) return { error: `Too many failed attempts. Try again in ${wait} seconds.` };
    if (!login || typeof password !== 'string' || !password || password.length > 256) return { error: 'Enter your user name and password.' };

    let profile: Profile | undefined;
    if (this.cfg.auth.mode === 'windows') {
      const m = /^(?:([A-Za-z0-9._-]{1,64})\\)?([A-Za-z0-9._-]{1,64})$/.exec(login);
      const domain = this.cfg.auth.domain!;
      if (!m) return { error: `Sign in as ${domain}\\your.name.` };
      const [, d, user] = m;
      if (d && d.toLowerCase() !== domain.toLowerCase() && d.toLowerCase() !== domain.split('.')[0].toLowerCase()) {
        this.fail(keys);
        return { error: `Only ${domain} accounts can sign in here.` };
      }
      const canonical = `${domain.split('.')[0].toUpperCase()}\\${user}`;
      if (this.cfg.auth.allow?.length && !this.cfg.auth.allow.some((a) => a.toLowerCase() === canonical.toLowerCase() || a.toLowerCase() === user.toLowerCase())) {
        this.fail(keys);
        return { error: 'Your account is not on the list for this course. Ask the course administrator.' };
      }
      let r: Awaited<ReturnType<WindowsVerifier>>;
      try {
        r = await this.verifier(domain, user, password);
      } catch (e) {
        return { error: (e as Error).message };
      }
      if (!r.ok || r.enabled === false) {
        this.fail(keys);
        return { error: 'The user name or password is not right.' };
      }
      const id = profileId(domain.split('.')[0], user);
      const existing = this.get(id);
      profile = {
        id,
        login: canonical,
        displayName: r.displayName || existing?.displayName || user,
        email: r.email || existing?.email,
        role: this.isConfiguredAdmin(canonical) || this.isConfiguredAdmin(user) ? 'admin' : (existing?.role ?? 'learner'),
        disabled: existing?.disabled,
        dailyTokens: existing?.dailyTokens,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      };
    } else {
      const p = this.get(profileId('local', login));
      // Hash even for an unknown name so timing does not reveal which names exist.
      const candidate = scrypt(password, p?.local?.salt ?? '00'.repeat(16));
      const ok = !!p?.local && crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(p.local.hash, 'hex'));
      if (!ok) {
        this.fail(keys);
        return { error: 'The user name or password is not right.' };
      }
      profile = { ...p!, role: this.isConfiguredAdmin(p!.login) ? 'admin' : p!.role };
    }
    if (profile.disabled) return { error: 'Your account has been disabled for this course. Ask the course administrator.' };
    for (const k of keys) this.failures.delete(k);
    profile.lastSeen = new Date().toISOString();
    this.save(profile);
    const session: Session = { id: crypto.randomBytes(32).toString('base64url'), user: profile.id, csrf: crypto.randomBytes(18).toString('base64url'), expiresAt: Date.now() + this.cfg.sessionMinutes * 60_000 };
    this.sessions.set(session.id, session);
    return { session, profile };
  }

  session(id: string | undefined): { session: Session; profile: Profile } | undefined {
    if (!id) return undefined;
    const s = this.sessions.get(id);
    if (!s) return undefined;
    if (s.expiresAt < Date.now()) {
      this.sessions.delete(id);
      return undefined;
    }
    const profile = this.get(s.user);
    if (!profile || profile.disabled) return undefined;
    s.expiresAt = Date.now() + this.cfg.sessionMinutes * 60_000;
    return { session: s, profile };
  }

  logout(id: string | undefined): void {
    if (id) this.sessions.delete(id);
  }

  endSessionsOf(userId: string): void {
    for (const [k, s] of this.sessions) if (s.user === userId) this.sessions.delete(k);
  }
}
