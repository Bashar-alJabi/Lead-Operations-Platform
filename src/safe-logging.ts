import { LogController, type FastifyReply, type FastifyRequest } from 'fastify';

const diagnosticCodes = new Set([
  '23502', '23503', '23505', '23514', '40001', '40P01', '55P03', '57014', '57P01',
  'EADDRINUSE', 'EACCES', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'CONNECTION_ENDED', 'CONNECT_TIMEOUT',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

export function safeErrorDiagnostics(error: unknown): { code: string } {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return { code: typeof code === 'string' && diagnosticCodes.has(code) ? code : 'UNEXPECTED_ERROR' };
}

export class SafeRequestLogController extends LogController {
  override routeNotFound(request: FastifyRequest) {
    request.log.info({ method: request.method }, 'route not found');
  }

  override defaultErrorLog(error: Error, request: FastifyRequest, reply: FastifyReply) {
    request.log[reply.statusCode >= 500 ? 'error' : 'info']({ ...safeErrorDiagnostics(error),
      route: request.routeOptions.url, statusCode: reply.statusCode }, 'request failed');
  }

  override writeHeadError(error: Error, request: FastifyRequest, reply: FastifyReply) {
    request.log.warn({ ...safeErrorDiagnostics(error), route: request.routeOptions.url, statusCode: reply.statusCode }, 'could not write response headers');
  }
}
