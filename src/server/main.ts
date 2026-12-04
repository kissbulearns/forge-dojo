import { aiStatus } from './ai';
import { loadConfig } from './config';
import { DojoServer } from './server';
import { Store } from './store';

const USAGE = `Forge Dojo — an AI adoption course you do, not read.

  dojo start [--demo] [--config <file>] [--port <n>]

  --demo     scripted model, local accounts, practice org — no Azure calls, no cost
  --config   path to dojo.config.json (default: ./dojo.config.json if present)
`;

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(USAGE);
    return;
  }
  if (cmd !== 'start') {
    console.error(`Unknown command "${cmd}".\n\n${USAGE}`);
    process.exit(2);
  }
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i > 0 ? args[i + 1] : undefined;
  };
  const demo = args.includes('--demo');
  const cfg = loadConfig(opt('--config'), demo);
  if (opt('--port')) cfg.port = Number(opt('--port'));
  const store = new Store(cfg.dataDir);
  const server = new DojoServer(cfg, store);
  const http = server.listen();
  http.on('error', (e) => {
    console.error(`Could not listen on ${cfg.host}:${cfg.port}: ${(e as Error).message}`);
    process.exit(1);
  });
  http.on('listening', () => {
    const scheme = server.tls ? 'https' : 'http';
    const host = cfg.host === '0.0.0.0' ? 'localhost' : cfg.host;
    console.log(`\n  Forge Dojo is running: ${scheme}://${host}:${cfg.port}\n`);
    if (demo) console.log('  DEMO MODE — scripted model, practice org, e-mails go to the outbox folder. Nothing is sent to Azure.');
    console.log(`  Data folder: ${cfg.dataDir}`);
    console.log(`  Sign-in: ${cfg.auth.mode === 'windows' ? `Windows accounts of ${cfg.auth.domain}` : 'local accounts'}`);
    const ai = aiStatus(cfg);
    console.log(`  AI: ${ai.detail}`);
    if (!server.tls) console.log('  WARNING: plain HTTP. Passwords and session cookies cross the network unencrypted. Add "tls" to the config for HTTPS.');
    if (!demo && !(cfg.pricing.inputPerMillion > 0 || cfg.pricing.outputPerMillion > 0)) console.log('  WARNING: "pricing" is zero, so the USD caps cannot work. Only the token caps apply. Enter your Azure rates.');
    if (cfg.python.enabled) console.log(`  Python: scripts run on this server with "${cfg.python.command}" under this account. Use a least-privilege service account.`);
    if (server.auth.needsSetup()) console.log(`\n  First run: open the page and create the administrator with this setup token:\n\n      ${server.auth.setupToken}\n`);
  });
  const stop = () => {
    http.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
