import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "silent"]).default("info"),
  /** Proxies de confianza delante. Con 0 se ignora X-Forwarded-For, que es falsificable. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  DEMO_RESET_MINUTES: z.coerce.number().positive().default(30),
  /** Peticiones por minuto e IP para crear tableros. */
  CREATE_BOARD_PER_MINUTE: z.coerce.number().int().positive().default(10),
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = Env.safeParse(env);
  if (result.success) return result.data;
  // Solo nombres y motivos: el valor de DATABASE_URL no debe acabar en los logs.
  const problems = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  throw new Error(`Configuración no válida\n  ${problems.join("\n  ")}`);
}
