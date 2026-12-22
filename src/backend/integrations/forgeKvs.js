import { ForgeKvsAPIError, WhereConditions, kvs } from "@forge/kvs";
import { KvsKeyExistsError } from "../repositories/kvs.interface";

// Keep Forge SDK declaration conflicts outside the strictly checked application code.
export const storage = {
  get: key => kvs.get(key),
  delete: key => kvs.delete(key),
  async set(key, value, options) {
    try {
      await kvs.set(key, value, options);
    } catch (error) {
      if (options?.keyPolicy === "FAIL_IF_EXISTS" && error instanceof ForgeKvsAPIError &&
          error.responseDetails.status === 409) throw new KvsKeyExistsError(key);
      throw error;
    }
  },
  async queryByPrefix(prefix, options) {
    let query = kvs.query().where("key", WhereConditions.beginsWith(prefix));
    if (options?.limit !== undefined) query = query.limit(options.limit);
    if (options?.cursor) query = query.cursor(options.cursor);
    const { results, nextCursor } = await query.getMany();
    return { results, ...(nextCursor ? { nextCursor } : {}) };
  },
};
