import type {
  FastifyPluginCallback,
  FastifyReply,
  FastifyRequest,
} from 'fastify';

import { ApiErrorCode } from '@colanode/core';
import { config } from '@colanode/server/lib/config';
import {
  proxyPluginIngressRequest,
  verifyIngressSession,
} from '@colanode/server/lib/plugins';

const PROXY_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

interface IngressParams {
  sessionId: string;
  '*'?: string;
}

export const pluginIngressRoutes: FastifyPluginCallback = (
  instance,
  _,
  done
) => {
  instance.removeAllContentTypeParsers();
  instance.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 },
    (_request, payload, parseDone) => {
      parseDone(null, payload);
    }
  );

  const handleIngress = async (
    request: FastifyRequest,
    reply: FastifyReply
  ) => {
    const params = request.params as IngressParams;
    const sessionId = params.sessionId;
    const wildcardPath = params['*'] ?? '';

    const verified = await verifyIngressSession(sessionId);
    if (!verified) {
      return reply.code(401).send({
        code: ApiErrorCode.TokenInvalid,
        message: 'Plugin session is invalid or expired.',
      });
    }

    const prefix = config.pathPrefix ? `/${config.pathPrefix}` : '';
    const ingressBasePath = `${prefix}/client/v1/plugins/ingress/${sessionId}`;

    return proxyPluginIngressRequest({
      request,
      reply,
      session: verified.session,
      entry: verified.entry,
      wildcardPath,
      ingressBasePath,
    });
  };

  instance.route({
    method: [...PROXY_METHODS],
    url: '/ingress/:sessionId',
    handler: handleIngress,
  });

  instance.route({
    method: [...PROXY_METHODS],
    url: '/ingress/:sessionId/*',
    handler: handleIngress,
  });

  done();
};
