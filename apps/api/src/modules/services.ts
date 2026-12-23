import { type ApiKey, ApiKeyInput, type CreatedApiKey, type Service, ServiceInput } from '@logkestrel/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.ts';
import { conflict, isUniqueViolation, notFound } from '../lib/errors.ts';
import { hashToken, randomToken } from '../lib/security.ts';
import { requireAdmin } from './auth.ts';

export const IdParams = z.object({ id: z.uuid() });

const KEY_COLUMNS = 'id, name, prefix, created_at AS "createdAt", last_used_at AS "lastUsedAt"';

export function serviceRoutes({ sql }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/services', async (): Promise<Service[]> => {
      const { rows } = await sql.query<Service>(
        `SELECT s.id, s.name, s.description,
                coalesce(
                  json_agg(json_build_object(
                    'id', k.id, 'name', k.name, 'prefix', k.prefix,
                    'createdAt', k.created_at, 'lastUsedAt', k.last_used_at
                  ) ORDER BY k.created_at) FILTER (WHERE k.id IS NOT NULL),
                  '[]'
                ) AS keys
           FROM services s
           LEFT JOIN api_keys k ON k.service_id = s.id AND k.revoked_at IS NULL
          GROUP BY s.id
          ORDER BY s.name`,
      );
      return rows;
    });

    app.post('/services', { preHandler: requireAdmin }, async (request, reply) => {
      const input = ServiceInput.parse(request.body);
      try {
        const { rows } = await sql.query<Omit<Service, 'keys'>>(
          'INSERT INTO services (name, description) VALUES ($1, $2) RETURNING id, name, description',
          [input.name, input.description],
        );
        return reply.code(201).send({ ...rows[0], keys: [] });
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict(`A service named ${input.name} already exists`);
        throw error;
      }
    });

    app.post('/services/:id/keys', { preHandler: requireAdmin }, async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const { name } = ApiKeyInput.parse(request.body);
      const secret = `lk_${randomToken()}`;
      const { rows } = await sql.query<ApiKey>(
        `INSERT INTO api_keys (service_id, name, prefix, key_hash)
         SELECT id, $2, $3, $4 FROM services WHERE id = $1 RETURNING ${KEY_COLUMNS}`,
        [id, name, secret.slice(0, 9), hashToken(secret)],
      );
      if (!rows[0]) throw notFound('Service');
      return reply.code(201).send({ ...rows[0], secret } satisfies CreatedApiKey);
    });

    app.delete('/keys/:id', { preHandler: requireAdmin }, async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const { rowCount } = await sql.query(
        'UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
        [id],
      );
      if (!rowCount) throw notFound('API key');
      return reply.code(204).send();
    });
  };
}
