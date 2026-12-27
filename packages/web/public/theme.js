// Va aparte y bloquea el pintado a propósito: evita el destello del tema equivocado
// y permite una CSP sin 'unsafe-inline' en scripts.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem("theme");
  } catch {
    // Almacenamiento bloqueado: se usa la preferencia del sistema.
  }
  const dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
