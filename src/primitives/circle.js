/**
 * Rasterización de circunferencias y círculos rellenos con el algoritmo
 * del punto medio.
 *
 * La circunferencia tiene simetría de ocho octantes: si (x, y) pertenece
 * a ella, también (±x, ±y) y (±y, ±x). Basta calcular el octante que va
 * de (0, r) a la diagonal x = y, donde la pendiente está entre 0 y −1 y
 * en cada paso x avanza 1 e y baja 0 o 1.
 */

/**
 * Recorre el primer octante con el algoritmo del punto medio y entrega
 * cada punto (x, y) calculado, relativo al centro.
 *
 * Variable de decisión: d = f(x + 1, y − ½), con f(x, y) = x² + y² − r²,
 * evaluada en el punto medio entre los dos candidatos. Si d < 0, el
 * punto medio está dentro y se conserva y; si no, y baja. d se actualiza
 * de forma incremental, solo con sumas enteras:
 *
 *   x = 0,  y = r,  d = 1 − r
 *   mientras x ≤ y:
 *     visitar(x, y)
 *     si d < 0:  d += 2x + 3
 *     si no:     d += 2(x − y) + 5;  y −= 1
 *     x += 1
 *
 * @param {number} radius Radio entero, r ≥ 0.
 * @param {(x: number, y: number) => void} visit Recibe cada punto del octante.
 */
function walkOctant(radius, visit) {
  let x = 0;
  let y = radius;
  let decision = 1 - radius;
  while (x <= y) {
    visit(x, y);
    if (decision < 0) {
      decision += 2 * x + 3;
    } else {
      decision += 2 * (x - y) + 5;
      y -= 1;
    }
    x += 1;
  }
}

/**
 * Circunferencia por el algoritmo del punto medio: cada punto del primer
 * octante se refleja en los ocho octantes.
 *
 * Puntos simétricos: (cx ± x, cy ± y) y (cx ± y, cy ± x)
 *
 * @param {number} cx Columna del centro.
 * @param {number} cy Fila del centro.
 * @param {number} radius Radio entero.
 * @param {(x: number, y: number) => void} plot Función que pinta cada píxel.
 */
export function midpointCircle(cx, cy, radius, plot) {
  walkOctant(Math.round(radius), (x, y) => {
    plot(cx + x, cy + y);
    plot(cx - x, cy + y);
    plot(cx + x, cy - y);
    plot(cx - x, cy - y);
    plot(cx + y, cy + x);
    plot(cx - y, cy + x);
    plot(cx + y, cy - x);
    plot(cx - y, cy - x);
  });
}

/**
 * Círculo relleno con el mismo recorrido: cada punto (x, y) del octante
 * define dos pares de tramos horizontales simétricos que cubren el
 * interior fila por fila (relleno por líneas de barrido).
 *
 * Tramos: filas cy ± y de cx − x a cx + x, y filas cy ± x de cx − y a cx + y
 *
 * @param {number} cx Columna del centro.
 * @param {number} cy Fila del centro.
 * @param {number} radius Radio entero.
 * @param {(xStart: number, xEnd: number, y: number) => void} span
 *   Pinta el tramo horizontal [xStart, xEnd] en la fila y.
 */
export function midpointDisc(cx, cy, radius, span) {
  walkOctant(Math.round(radius), (x, y) => {
    span(cx - x, cx + x, cy + y);
    span(cx - x, cx + x, cy - y);
    span(cx - y, cx + y, cy + x);
    span(cx - y, cx + y, cy - x);
  });
}
