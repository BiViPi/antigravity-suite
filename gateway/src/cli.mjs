import { configuredModels, loadConfig } from './config.mjs';
import { syncIde } from './ide-settings.mjs';
import { PLACEHOLDER_THOUGHT_SIGNATURE } from './replay-cache.mjs';
import { readSse } from './responses.mjs';
import { startGateway, stopGateway as closeGateway } from './server.mjs';
import {
  detectInstallTargets, gatewayHealthy, installAll, printInstallTargets, stopGateway, uninstallAll,
} from './install.mjs';

function baseUrl(port) {
  return 'http://127.0.0.1:' + port;
}

async function testTools(cfg) {
  let server;
  let base = baseUrl(cfg.port);
  try {
    if (!await gatewayHealthy(base)) {
      server = await startGateway(cfg, { port: 0 });
      base = baseUrl(server.address().port);
    }
    const [model] = configuredModels(cfg);
    const path = '/v1beta/models/' + encodeURIComponent(model.id + '@' + model.defaultEffort) +
      ':streamGenerateContent?alt=sse';
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Call get_weather for Hanoi now. Use the tool before answering.' }] }],
        tools: [{ functionDeclarations: [{
          name: 'get_weather',
          description: 'Get the weather in a city.',
          parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
        }] }],
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Gateway returned HTTP ' + response.status);
    }
    let found = false;
    let finished = false;
    for await (const data of readSse(response.body)) {
      const event = JSON.parse(data);
      if (event.error) throw new Error('Gateway stream failed');
      for (const part of event.candidates?.[0]?.content?.parts ?? []) {
        if (!part.functionCall) continue;
        if (part.thoughtSignature !== PLACEHOLDER_THOUGHT_SIGNATURE) throw new Error('Invalid thoughtSignature');
        if (part.functionCall.name === 'get_weather') found = true;
      }
      finished ||= !!event.candidates?.[0]?.finishReason;
    }
    if (!found || !finished) throw new Error('Expected get_weather tool call and stream completion');
    console.log('PASS get_weather functionCall with valid thoughtSignature');
  } finally {
    if (server) await closeGateway(server);
  }
}

async function main([command, ...args]) {
  if (command === 'sync-ide') {
    if (args.some(arg => !['--dry-run', '--remove'].includes(arg))) throw new Error('Unknown sync-ide option');
    const dryRun = args.includes('--dry-run');
    const changes = await syncIde({ dryRun, remove: args.includes('--remove') });
    console.log(dryRun ? 'Dry run. No files written.' : 'IDE settings sync complete.');
    console.log(changes.length ? changes.join('\n') : 'No changes needed.');
    return;
  }
  if (command === 'detect' && args.length === 0) {
    printInstallTargets(detectInstallTargets());
    return;
  }
  const setup = ['install', 'uninstall'].includes(command);
  const validArgs = args.length === 0 || (setup && args.length === 1 && args[0] === '--dry-run');
  if (!validArgs || (!setup && !['start', 'status', 'stop', 'test-tools'].includes(command))) {
    throw new Error('Usage: node src/cli.mjs start | status | stop | detect | test-tools | ' +
      'install [--dry-run] | uninstall [--dry-run] | sync-ide [--dry-run] [--remove]');
  }

  const cfg = await loadConfig();
  if (setup) {
    const action = command === 'install' ? installAll : uninstallAll;
    await action({ cfg, dryRun: args.includes('--dry-run') });
  } else if (command === 'stop') {
    await stopGateway({ port: cfg.port });
  } else if (command === 'start') {
    let server;
    try {
      server = await startGateway(cfg);
    } catch (error) {
      if (error.code === 'EADDRINUSE') throw new Error('Gateway port is already in use');
      throw new Error('Unable to start the gateway on 127.0.0.1');
    }
    let stopping = false;
    async function shutdown() {
      if (stopping) return;
      stopping = true;
      try {
        await closeGateway(server);
      } catch {
        console.error('FAIL Gateway shutdown failed');
        process.exitCode = 1;
      }
    }
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    console.log('Gateway listening at ' + baseUrl(server.address().port) + ' (' + cfg.authMode + ')');
  } else if (command === 'status') {
    const url = baseUrl(cfg.port);
    if (!await gatewayHealthy(url)) throw new Error('Gateway is down at ' + url);
    const result = await fetch(url + '/stats', { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!result?.ok) throw new Error('Gateway is up, but stats are unavailable');
    console.log(JSON.stringify({ ok: true, ...await result.json() }));
  } else {
    await testTools(cfg);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const message = error instanceof SyntaxError || error instanceof TypeError
    ? 'Invalid data or connection failed' : error.message;
  console.error('FAIL ' + message);
  process.exitCode = 1;
}
