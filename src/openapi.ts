import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

/** Each module registers its routes here with the same Zod schemas that validate requests. */
export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

export const errorSchema = registry.register(
  'Error',
  z.object({
    error: z.object({
      code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
      message: z.string(),
      details: z.unknown().optional(),
      request_id: z.string(),
    }),
  }),
);

type RouteDoc = {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string;
  tag: string;
  summary: string;
  description?: string;
  auth?: boolean;
  params?: z.ZodObject;
  query?: z.ZodObject;
  headers?: z.ZodObject;
  body?: z.ZodType;
  status?: number;
  response: z.ZodType;
  errors?: Record<number, string>;
};

/** Documents one JSON route. Validation and login errors are added automatically. */
export function documentRoute(doc: RouteDoc) {
  const errors: Record<number, string> = {};
  if (doc.body) errors[400] = 'The request is not valid';
  if (doc.auth) {
    errors[401] = 'Missing or invalid token';
    errors[403] = 'Not allowed for this user';
  }
  if (doc.path.startsWith('/api/') && (doc.auth || doc.body)) errors[429] = 'Too many requests';
  Object.assign(errors, doc.errors);
  registry.registerPath({
    method: doc.method,
    path: doc.path,
    tags: [doc.tag],
    summary: doc.summary,
    ...(doc.description && { description: doc.description }),
    ...(doc.auth && { security: [{ bearerAuth: [] }] }),
    request: {
      ...(doc.params && { params: doc.params }),
      ...(doc.query && { query: doc.query }),
      ...(doc.headers && { headers: doc.headers }),
      ...(doc.body && {
        body: { required: true, content: { 'application/json': { schema: doc.body } } },
      }),
    },
    responses: {
      [doc.status ?? 200]: {
        description: 'Success',
        content: { 'application/json': { schema: doc.response } },
      },
      ...Object.fromEntries(
        Object.entries(errors).map(([status, description]) => [
          status,
          { description, content: { 'application/json': { schema: errorSchema } } },
        ]),
      ),
    },
  });
}

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Tomato Live API',
      version: '0.1.0',
      description: 'Order dispatch and live tracking. All money values are integer paise.',
    },
    servers: [{ url: '/' }],
  });
}
