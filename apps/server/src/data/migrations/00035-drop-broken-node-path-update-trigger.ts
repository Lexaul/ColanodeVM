import { Migration, sql } from 'kysely';

export const dropBrokenNodePathUpdateTrigger: Migration = {
  up: async (db) => {
    await sql`
      DROP TRIGGER IF EXISTS trg_update_node_path ON nodes;
      DROP FUNCTION IF EXISTS fn_update_node_path();
    `.execute(db);
  },
  down: async (db) => {
    // Intentionally left empty; node_paths reparenting is managed transactionally by moveNode.
    void db;
  },
};
