import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { transaction } from './db.js';
import type { Actor, Role } from './domain.js';
import type { Provision } from './schema.js';

export async function provision(
  db: Pool,
  input: Provision,
  sign: (actor: Actor) => string,
  fleet = randomUUID(),
) {
  const { riders, restaurants, customers, near, rider_capacity } = input;
  return transaction(db, async (tx) => {
    const { rows } = await tx.query<{ id: string; role: Role; capacity: number }>(
      `
      INSERT INTO actors(role,fleet,lat,lng,capacity)
      SELECT kind::actor_role,$1,$2,$3,CASE WHEN kind='rider' THEN $4::int ELSE 0 END
      FROM (VALUES ('rider',$5::int),('customer',$6::int),('restaurant',$7::int)) specs(kind,n)
      CROSS JOIN LATERAL generate_series(1,n)
      RETURNING id,role,capacity`,
      [fleet, near.lat, near.lng, rider_capacity, riders, customers, restaurants],
    );
    const group = (role: Role) =>
      rows
        .filter((a) => a.role === role)
        .map(({ id, capacity }) => ({
          id,
          token: sign({ sub: id, role, fleet }),
          ...(role === 'rider' ? { capacity } : {}),
        }));
    // Seed a first heartbeat. The next real ping overwrites it.
    await tx.query(
      `INSERT INTO positions(rider_id,lat,lng)
      SELECT id,lat,lng FROM actors WHERE id=ANY($1::uuid[])`,
      [rows.filter((a) => a.role === 'rider').map((a) => a.id)],
    );
    return { riders: group('rider'), restaurants: group('restaurant'), customers: group('customer') };
  });
}
export async function demoActors(db: Pool, sign: (actor: Actor) => string) {
  return provision(
    db,
    { riders: 1, restaurants: 1, customers: 1, rider_capacity: 2, near: { lat: 12.9716, lng: 77.5946 } },
    sign,
    randomUUID(),
  );
}
