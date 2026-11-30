/**
 * Rasterización de segmentos de recta: decidir qué píxeles de la rejilla
 * representan mejor el segmento continuo entre dos puntos.
 *
 * Ambas funciones reciben extremos enteros y una función `plot(x, y, i)`
 * que pinta el píxel (x, y); `i` es el número de paso a lo largo del
 * segmento (0 en el primer extremo), útil para trazos discontinuos.
 * Separar el algoritmo del destino permite usarlo igual sobre la capa de
 * interfaz, en las pruebas o en las mediciones.
 */

/**
 * @callback PlotFunction
 * @param {number} x Columna del píxel.
 * @param {number} y Fila del píxel.
 * @param {number} step Número de paso a lo largo del segmento.
 */

/**
 * Algoritmo de Bresenham generalizado a los ocho octantes. Trabaja solo
 * con sumas, restas y comparaciones de enteros: el término de error
 * acumula cuánto se aleja la rejilla de la recta ideal y decide en cada
 * paso si avanzar en x, en y o en ambos.
 *
 * Algoritmo:
 *   dx = |x1 − x0|,  dy = |y1 − y0|
 *   sx = x0 < x1 ? 1 : −1,  sy = y0 < y1 ? 1 : −1
 *   err = dx − dy
 *   repetir:
 *     pintar(x0, y0)
 *     si x0 = x1 y y0 = y1: terminar
 *     e2 = 2·err
 *     si e2 > −dy: err −= dy;  x0 += sx
 *     si e2 <  dx: err += dx;  y0 += sy
 *
 * Pinta max(dx, dy) + 1 píxeles, con conectividad de 8 vecinos.
 *
 * @param {number} x0 Columna inicial.
 * @param {number} y0 Fila inicial.
 * @param {number} x1 Columna final.
 * @param {number} y1 Fila final.
 * @param {PlotFunction} plot Función que pinta cada píxel.
 */
export function bresenhamLine(x0, y0, x1, y1, plot) {
  let x = Math.round(x0);
  let y = Math.round(y0);
  const xEnd = Math.round(x1);
  const yEnd = Math.round(y1);
  const dx = Math.abs(xEnd - x);
  const dy = Math.abs(yEnd - y);
  const sx = x < xEnd ? 1 : -1;
  const sy = y < yEnd ? 1 : -1;
  let error = dx - dy;

  for (let step = 0; ; step++) {
    plot(x, y, step);
    if (x === xEnd && y === yEnd) {
      return;
    }
    const doubled = 2 * error;
    if (doubled > -dy) {
      error -= dy;
      x += sx;
    }
    if (doubled < dx) {
      error += dx;
      y += sy;
    }
  }
}

/**
 * Analizador diferencial digital (DDA): avanza un píxel por paso en el
 * eje de mayor recorrido y suma al otro eje la pendiente en punto
 * flotante, redondeando en cada paso.
 *
 * Fórmulas:
 *   pasos = max(|x1 − x0|, |y1 − y0|)
 *   Δx = (x1 − x0) / pasos,   Δy = (y1 − y0) / pasos
 *   (xᵢ, yᵢ) = (x0 + i·Δx, y0 + i·Δy),   pintar(round(xᵢ), round(yᵢ))
 *
 * Pinta los mismos max(dx, dy) + 1 píxeles que Bresenham, pero con una
 * suma de punto flotante y un redondeo por eje en cada paso, y con error
 * de redondeo acumulado en segmentos largos.
 *
 * @param {number} x0 Columna inicial.
 * @param {number} y0 Fila inicial.
 * @param {number} x1 Columna final.
 * @param {number} y1 Fila final.
 * @param {PlotFunction} plot Función que pinta cada píxel.
 */
export function ddaLine(x0, y0, x1, y1, plot) {
  const startX = Math.round(x0);
  const startY = Math.round(y0);
  const dx = Math.round(x1) - startX;
  const dy = Math.round(y1) - startY;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) {
    plot(startX, startY, 0);
    return;
  }
  const xIncrement = dx / steps;
  const yIncrement = dy / steps;
  let x = startX;
  let y = startY;
  for (let step = 0; step <= steps; step++) {
    plot(Math.round(x), Math.round(y), step);
    x += xIncrement;
    y += yIncrement;
  }
}
