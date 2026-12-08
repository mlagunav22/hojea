// Aplica el tema y la densidad guardados antes de que se pinte la página, para que no parpadee.
try {
  const theme = localStorage.getItem("hojea.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  if (localStorage.getItem("hojea.density") === "compact") document.documentElement.dataset.density = "compact";
} catch {
  // Sin almacenamiento se usan los valores por defecto.
}
