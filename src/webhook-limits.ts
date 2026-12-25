import type { FastifyRequest } from 'fastify';

// Provider callbacks arrive in bursts for a whole connection, often from few addresses. Limit each connection on its own,
// so one busy or abused callback cannot consume the allowance of another.
export const webhookRateLimit = { max: 3000, timeWindow: '1 minute',
  keyGenerator: (request: FastifyRequest) => `${request.ip}:${(request.params as { id?: string }).id ?? ''}` };
