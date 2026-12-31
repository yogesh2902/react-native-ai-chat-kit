/** Shared by the Postgres storages: works with pg, Neon and anything alike. */
export type Row = Record<string, unknown>;
export type PostgresOptions = {
  /** Run a query, e.g. `(text, values) => pool.query(text, values)`. */
  query: (text: string, values: unknown[]) => Promise<{ rows: Row[] } | Row[]>;
  table?: string;
};

/** Table names go into the SQL as they are, so only plain ones are accepted. */
export function tableName(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(name)) throw new Error(`"${name}" is not a valid table name.`);
  return name;
}

export const runner = (options: PostgresOptions) => async (text: string, values: unknown[]): Promise<Row[]> => {
  const result = await options.query(text, values);
  return Array.isArray(result) ? result : result.rows;
};

export function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
