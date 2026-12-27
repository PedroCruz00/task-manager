import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";

/** Cada persona es un contexto de navegador aislado, como dos equipos distintos. */
async function person(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext({ locale: "es", ...options });
  return context.newPage();
}

async function createBoard(page: Page, cards: string[] = []) {
  await page.goto("/");
  await page.getByLabel("Nombre del tablero").fill("Prueba");
  await page.getByRole("button", { name: "Crear tablero" }).click();
  const first = column(page, "Pendiente");
  await first.getByRole("button", { name: "+ Añadir tarjeta" }).click();
  for (const title of cards) {
    await first.getByLabel("Título de la tarjeta").fill(title);
    await first.getByLabel("Título de la tarjeta").press("Enter");
    await expect(card(first, title)).toBeVisible();
  }
  await first.getByRole("button", { name: "Cancelar" }).click();
  return page.url();
}

const column = (page: Page, name: string) => page.getByRole("region", { name: `${name},` });
const card = (within: ReturnType<typeof column>, name: string) =>
  within.getByRole("listitem").getByRole("button", { name });
const titles = (page: Page, name: string) => column(page, name).getByRole("listitem");

async function drag(page: Page, name: string, to: string) {
  const from = (await card(column(page, "Pendiente"), name).boundingBox())!;
  const target = (await column(page, to).boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 15);
  await page.mouse.down();
  await page.mouse.move(target.x + 100, target.y + 90, { steps: 10 });
  await page.mouse.up();
}

test("una persona arrastra una tarjeta y la otra la ve moverse", async ({ browser }) => {
  const ana = await person(browser);
  const luis = await person(browser);
  await luis.goto(await createBoard(ana, ["Escribir el informe", "Llamar al banco"]));
  await expect(titles(luis, "Pendiente")).toHaveText(["Escribir el informe", "Llamar al banco"]);

  // Si Luis recargara, esta marca desaparecería: el cambio tiene que llegar solo.
  await luis.evaluate(() => Object.assign(window, { sameLoad: true }));
  await drag(ana, "Escribir el informe", "En curso");

  await expect(titles(luis, "En curso")).toHaveText(["Escribir el informe"]);
  await expect(titles(luis, "Pendiente")).toHaveText(["Llamar al banco"]);
  await expect(titles(ana, "En curso")).toHaveText(["Escribir el informe"]);
  expect(await luis.evaluate(() => "sameLoad" in window)).toBe(true);
});

test("se ve quién edita y un choque de textos no pierde ninguno", async ({ browser }) => {
  const ana = await person(browser);
  const luis = await person(browser);
  await luis.goto(await createBoard(ana, ["Original"]));

  await card(column(luis, "Pendiente"), "Original").click();
  await expect(column(ana, "Pendiente").getByText("edita ahora")).toBeVisible();
  await luis.getByLabel("Título").fill("Versión de Luis");

  await card(column(ana, "Pendiente"), "Original").click();
  await ana.getByLabel("Título").fill("Versión de Ana");
  await ana.getByRole("button", { name: "Guardar" }).click();

  const alert = luis.getByRole("alert");
  await expect(alert).toContainText("Versión de Ana");
  await expect(luis.getByLabel("Título")).toHaveValue("Versión de Luis");
  await alert.getByRole("button", { name: "Guardar la mía encima" }).click();
  await expect(titles(ana, "Pendiente")).toContainText(["Versión de Luis"]);
});

test("sin conexión se sigue trabajando y al volver se envía una sola vez", async ({ browser }) => {
  const ana = await person(browser);
  const luis = await person(browser);
  let online = true;
  let cut = () => {};
  await ana.routeWebSocket("**/ws", (ws) => {
    if (!online) return void ws.close();
    ws.connectToServer();
    cut = () => void ws.close();
  });
  await luis.goto(await createBoard(ana, ["Enviar la factura"]));

  online = false;
  cut();
  await expect(ana.getByText("Sin conexión.")).toBeVisible();
  await drag(ana, "Enviar la factura", "Hecho");
  await expect(titles(ana, "Hecho")).toHaveText(["Enviar la factura"]);
  await expect(ana.getByText("1 cambio por enviar")).toBeVisible();
  await expect(titles(luis, "Hecho")).toHaveCount(0);

  online = true;
  // Nadie pulsa «Reintentar»: tiene que recuperarse sola tras la espera entre intentos.
  await expect(ana.getByText("Sin conexión.")).toBeHidden({ timeout: 20_000 });
  await expect(titles(luis, "Hecho")).toHaveText(["Enviar la factura"]);
});

test("se puede mover una tarjeta solo con el teclado", async ({ page }) => {
  await createBoard(page, ["Uno", "Dos"]);
  await card(column(page, "Pendiente"), "Dos").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(titles(page, "Pendiente")).toHaveText(["Dos", "Uno"]);
  await page.keyboard.press("Alt+ArrowRight");
  await expect(titles(page, "En curso")).toHaveText(["Dos"]);
  await expect(card(column(page, "En curso"), "Dos")).toBeFocused();
  await expect(page.getByText("Dos: En curso, posición 1 de 1.")).toBeAttached();
});

test("un enlace incorrecto se explica en vez de cargar sin fin", async ({ page }) => {
  await page.goto(`/b/00000000-0000-4000-8000-000000000000#${"A".repeat(22)}`);
  await expect(page.getByRole("heading", { name: "No encontramos este tablero" })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`accesibilidad y CSP, tema ${colorScheme}`, async ({ browser }) => {
    const page = await person(browser, { colorScheme, reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const check = async () => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    };
    await page.goto("/");
    await check();
    await createBoard(page, ["Una tarjeta"]);
    await check();
    await card(column(page, "Pendiente"), "Una tarjeta").click();
    await check();
    expect(errors).toEqual([]);
  });
}
