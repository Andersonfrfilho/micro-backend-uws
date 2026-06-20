import { env } from '@config/env';

export function buildOpenApiSpec() {
  const baseUrl =
    env.NODE_ENV === 'production'
      ? env.BASE_URL_PRODUCTION
      : env.NODE_ENV === 'test'
        ? env.BASE_URL_STAGING
        : `http://localhost:${env.PORT}`;

  return {
    openapi: '3.1.0',
    info: {
      title: 'micro-backend-uws',
      description: 'uWebSockets.js + Bun backend — performance comparison template with NestJS',
      version: '1.0.0',
    },
    servers: [{ url: baseUrl, description: `${env.NODE_ENV} server` }],
    tags: [
      { name: 'Health', description: 'Service health & infrastructure checks' },
      { name: 'User', description: 'User management' },
      { name: 'Pokemon', description: 'Pokémon data via PokeAPI (cache demo)' },
      { name: 'Notification', description: 'In-app notifications (MongoDB)' },
    ],
    paths: {
      '/health': {
        get: {
          tags: ['Health'],
          summary: 'Liveness check',
          responses: {
            '200': { description: 'Service is up', content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthStatus' } } } },
          },
        },
      },
      '/health/cache-test': {
        get: { tags: ['Health'], summary: 'Redis cache test', responses: { '200': { description: 'Cache test results' } } },
      },
      '/health/queue-test': {
        get: { tags: ['Health'], summary: 'RabbitMQ queue test', responses: { '200': { description: 'Queue test results' } } },
      },
      '/user': {
        get: {
          tags: ['User'],
          summary: 'List users',
          responses: { '200': { description: 'Users list (with cache info)' } },
        },
        post: {
          tags: ['User'],
          summary: 'Create user',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateUserInput' } } } },
          responses: {
            '201': { description: 'User created', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserResponse' } } } },
            '409': { description: 'User already exists' },
            '422': { description: 'Validation error' },
          },
        },
      },
      '/pokemon': {
        get: {
          tags: ['Pokemon'],
          summary: 'List Pokémons',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
          ],
          responses: { '200': { description: 'Pokémon list' } },
        },
      },
      '/pokemon/{idOrName}': {
        get: {
          tags: ['Pokemon'],
          summary: 'Get Pokémon by ID or name',
          parameters: [{ name: 'idOrName', in: 'path', required: true, schema: { type: 'string' }, example: 'pikachu' }],
          responses: { '200': { description: 'Pokémon data' } },
        },
      },
      '/pokemon/{idOrName}/abilities': {
        get: {
          tags: ['Pokemon'],
          summary: 'Get Pokémon abilities',
          parameters: [{ name: 'idOrName', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Abilities list' } },
        },
      },
      '/pokemon/{idOrName}/species': {
        get: {
          tags: ['Pokemon'],
          summary: 'Get Pokémon species',
          parameters: [{ name: 'idOrName', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Species data' } },
        },
      },
      '/pokemon/cache-demo/{idOrName}': {
        get: {
          tags: ['Pokemon'],
          summary: 'Cache demo — two sequential calls showing cache hit',
          parameters: [{ name: 'idOrName', in: 'path', required: true, schema: { type: 'string' }, example: 'charmander' }],
          responses: { '200': { description: 'Cache timing comparison' } },
        },
      },
      '/notification': {
        get: {
          tags: ['Notification'],
          summary: 'List notifications',
          parameters: [{ name: 'userId', in: 'query', schema: { type: 'string' } }],
          responses: { '200': { description: 'Notifications list' } },
        },
        post: {
          tags: ['Notification'],
          summary: 'Create notification',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateNotificationInput' } } } },
          responses: { '201': { description: 'Notification created' } },
        },
      },
      '/notification/mark-all-read': {
        patch: {
          tags: ['Notification'],
          summary: 'Mark all notifications as read',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'] } } } },
          responses: { '204': { description: 'All marked as read' } },
        },
      },
      '/notification/{id}': {
        get: {
          tags: ['Notification'],
          summary: 'Get notification by ID',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Notification' }, '404': { description: 'Not found' } },
        },
        put: {
          tags: ['Notification'],
          summary: 'Update notification',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateNotificationInput' } } } },
          responses: { '200': { description: 'Updated notification' } },
        },
        delete: {
          tags: ['Notification'],
          summary: 'Delete notification',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '204': { description: 'Deleted' } },
        },
      },
      '/notification/{id}/mark-read': {
        patch: {
          tags: ['Notification'],
          summary: 'Mark notification as read',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Marked as read' } },
        },
      },
    },
    components: {
      schemas: {
        HealthStatus: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['ok', 'degraded'] },
            service: { type: 'string' },
            uptime: { type: 'number' },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        CreateUserInput: {
          type: 'object',
          required: ['name', 'lastName', 'cpf', 'rg', 'email', 'password', 'gender', 'birthDate'],
          properties: {
            name: { type: 'string' },
            lastName: { type: 'string' },
            cpf: { type: 'string', example: '12345678901' },
            rg: { type: 'string' },
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 8 },
            gender: { type: 'string', enum: ['male', 'female', 'other', 'prefer_not_to_say'] },
            birthDate: { type: 'string', format: 'date' },
            details: { type: 'object', additionalProperties: true },
          },
        },
        UserResponse: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            lastName: { type: 'string' },
            email: { type: 'string' },
            cpf: { type: 'string' },
            active: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        CreateNotificationInput: {
          type: 'object',
          required: ['userId', 'title', 'message', 'type'],
          properties: {
            userId: { type: 'string' },
            title: { type: 'string' },
            message: { type: 'string' },
            type: { type: 'string', enum: ['info', 'warning', 'error', 'success'] },
            metadata: { type: 'object', additionalProperties: true },
          },
        },
        UpdateNotificationInput: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            message: { type: 'string' },
            type: { type: 'string', enum: ['info', 'warning', 'error', 'success'] },
            metadata: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  };
}

export const SWAGGER_HTML = (specUrl: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>micro-backend-uws — API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: '${specUrl}',
      dom_id: '#swagger-ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
      layout: 'BaseLayout',
    });
  </script>
</body>
</html>`;
