import { z } from "zod";

// Zod compila validadores con `new Function`, que nuestra CSP prohíbe. Debe importarse
// antes que ningún esquema, porque cada uno lo decide al crearse.
z.config({ jitless: true });
