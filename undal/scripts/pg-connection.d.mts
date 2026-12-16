/** Single-host PostgreSQL URLs only; errors contain no connection values. */
export declare function postgresEnvironment(
  dsn: string, parent?: Record<string, string | undefined>,
): Record<string, string | undefined>;
