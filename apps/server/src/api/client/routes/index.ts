import { FastifyPluginCallback } from 'fastify';

import { accountRoutes } from '@colanode/server/api/client/routes/accounts';
import { authRoutes } from '@colanode/server/api/client/routes/auth';
import { avatarRoutes } from '@colanode/server/api/client/routes/avatars';
import { pluginIngressRoutes } from '@colanode/server/api/client/routes/plugins/ingress';
import { socketRoutes } from '@colanode/server/api/client/routes/sockets';
import { workspaceRoutes } from '@colanode/server/api/client/routes/workspaces';

export const clientRoutes: FastifyPluginCallback = (instance, _, done) => {
  instance.register(socketRoutes, { prefix: '/sockets' });
  instance.register(accountRoutes, { prefix: '/accounts' });
  instance.register(authRoutes, { prefix: '/auth' });
  instance.register(avatarRoutes, { prefix: '/avatars' });
  instance.register(pluginIngressRoutes, { prefix: '/plugins' });
  instance.register(workspaceRoutes, { prefix: '/workspaces' });

  done();
};
