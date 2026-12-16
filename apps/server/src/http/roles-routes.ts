import type { FastifyInstance } from 'fastify';
import type { RoleCatalogResponse } from '@townsquare/shared';
import type { RoleRegistry } from '../roles/role-registry.js';

export function registerRoleRoutes(app: FastifyInstance, registry: RoleRegistry): void {
  app.get('/api/roles', async (): Promise<RoleCatalogResponse> => {
    const catalog = registry.catalog;
    return {
      libraries: registry.libraries,
      roles: catalog.roles().map(({ role, source, libraryId }) => ({ ...role, source, libraryId })),
      editions: catalog.editions().map((e) => ({
        id: e.id,
        name: e.name,
        libraryId: e.libraryId,
        roles: (e.roles ?? []).map((id) => catalog.canonicalId(id)),
      })),
      nightOrderSpecials: catalog.nightOrderSpecials(),
      jinxes: catalog.jinxes(),
    };
  });
}
