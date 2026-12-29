import { isAiConfigured, parseAiPluginConfig } from './config.js';
import { createAiPluginServer } from './server.js';

const config = parseAiPluginConfig();
const { server, close } = createAiPluginServer(config);

server.listen(config.port, '0.0.0.0', () => {
  const configured = isAiConfigured(config) ? 'configured' : 'not configured';
  console.log(
    `colanode-plugin-ai listening on http://0.0.0.0:${config.port} (provider: ${configured})`
  );
});

const shutdown = () => {
  void close().finally(() => {
    process.exit(0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
