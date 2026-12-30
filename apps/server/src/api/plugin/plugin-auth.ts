import { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';

import { ApiErrorCode } from '@colanode/core';
import {
  type PluginTokenPayload,
  verifyPluginToken,
} from '@colanode/server/lib/plugins';

declare module 'fastify' {
  interface FastifyRequest {
    pluginContext: PluginTokenPayload;
  }
}

const extractPluginToken = (headers: Record<string, unknown>): string | null => {
  const custom = headers['x-colanode-plugin-token'];
  if (typeof custom === 'string' && custom.trim().length > 0) {
    return custom.trim();
  }

  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.trim().length > 0) {
    const parts = auth.trim().split(/\s+/);
    if (parts.length === 2 && parts[0]?.toLowerCase() === 'bearer' && parts[1]) {
      return parts[1];
    }
    if (parts.length === 1 && parts[0]) {
      return parts[0];
    }
  }

  return null;
};

const pluginAuthenticatorCallback: FastifyPluginCallback = (
  fastify,
  _,
  done
) => {
  if (!fastify.hasRequestDecorator('pluginContext')) {
    fastify.decorateRequest('pluginContext');
  }

  fastify.addHook('onRequest', async (request, reply) => {
    const token = extractPluginToken(request.headers as Record<string, unknown>);
    if (!token) {
      return reply.code(401).send({
        code: ApiErrorCode.TokenMissing,
        message: 'Plugin token is required.',
      });
    }

    const payload = await verifyPluginToken(token);
    if (!payload) {
      return reply.code(401).send({
        code: ApiErrorCode.TokenInvalid,
        message: 'Plugin token is invalid or expired.',
      });
    }

    request.pluginContext = payload;
  });

  done();
};

export const pluginAuthenticator = fp(pluginAuthenticatorCallback);
