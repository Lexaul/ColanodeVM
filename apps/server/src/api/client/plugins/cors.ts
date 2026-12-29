import cors from '@fastify/cors';
import { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';

import { config } from '@colanode/server/lib/config';

const PLUGIN_CORS_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'];

const corsCallback: FastifyPluginCallback = (fastify, _, done) => {
  const prefix = config.pathPrefix ? `/${config.pathPrefix}` : '';
  const ingressPrefix = `${prefix}/client/v1/plugins/ingress/`;

  fastify.register(cors, {
    delegator: (req, callback) => {
      const urlPath = (req.url ?? '').split('?')[0] ?? '';
      if (urlPath.startsWith(ingressPrefix)) {
        callback(null, {
          origin: (origin, originCallback) => {
            if (origin === 'null') {
              originCallback(null, '*');
              return;
            }
            originCallback(null, false);
          },
          methods: PLUGIN_CORS_METHODS,
          credentials: false,
          maxAge: 600,
        });
        return;
      }

      callback(null, {
        origin: config.cors.origin,
        methods: PLUGIN_CORS_METHODS,
        credentials: true,
        maxAge: config.cors.maxAge,
      });
    },
  });

  done();
};

export const corsPlugin = fp(corsCallback);
