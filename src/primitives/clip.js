/**
 * Recorte de segmentos contra una ventana rectangular con el algoritmo
 * de Cohen-Sutherland.
 *
 * El plano se divide en nueve regiones alrededor de la ventana y cada
 * punto recibe un código de 4 bits que indica de qué lados queda fuera.
 * Con los códigos de ambos extremos se decide casi siempre sin calcular
 * intersecciones:
 *   - c0 | c1 = 0: ambos dentro, se acepta el segmento entero.
 *   - c0 & c1 ≠ 0: ambos fuera del mismo lado, se rechaza entero.
 *   - En otro caso se corta contra uno de los lados y se repite.
 *
 * Coordenadas del canvas: el eje y crece hacia abajo, así que "arriba"
 * significa y < yMin.
 */

/** Bits del código de región. */
export const OutCode = Object.freeze({
  INSIDE: 0b0000,
  LEFT: 0b0001,
  RIGHT: 0b0010,
  BOTTOM: 0b0100,
  TOP: 0b1000,
});

/**
 * @typedef {object} ClipWindow
 * @property {number} xMin
 * @property {number} yMin
 * @property {number} xMax
 * @property {number} yMax
 */

/**
 * Código de región de 4 bits de un punto respecto a la ventana.
 *
 *   1001 | 1000 | 1010
 *   -----+------+-----
 *   0001 | 0000 | 0010
 *   -----+------+-----
 *   0101 | 0100 | 0110
 *
 * @param {number} x
 * @param {number} y
 * @param {ClipWindow} window Ventana de recorte.
 * @returns {number} Combinación de bits de OutCode.
 */
export function outCode(x, y, window) {
  let code = OutCode.INSIDE;
  if (x < window.xMin) {
    code |= OutCode.LEFT;
  } else if (x > window.xMax) {
    code |= OutCode.RIGHT;
  }
  if (y < window.yMin) {
    code |= OutCode.TOP;
  } else if (y > window.yMax) {
    code |= OutCode.BOTTOM;
  }
  return code;
}

/**
 * Recorta el segmento (x0, y0)–(x1, y1) a la ventana.
 *
 * Intersección con un lado horizontal y = yb:  x = x0 + (x1 − x0)·(yb − y0)/(y1 − y0)
 * Intersección con un lado vertical   x = xb:  y = y0 + (y1 − y0)·(xb − x0)/(x1 − x0)
 *
 * Cada iteración sustituye un extremo exterior por su intersección con
 * un lado de la ventana, así que el ciclo termina en a lo sumo cuatro
 * cortes.
 *
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {ClipWindow} window Ventana de recorte.
 * @returns {{x0: number, y0: number, x1: number, y1: number}|null}
 *   El tramo visible, o null si el segmento queda completamente fuera.
 */
export function clipLine(x0, y0, x1, y1, window) {
  let code0 = outCode(x0, y0, window);
  let code1 = outCode(x1, y1, window);

  for (;;) {
    if ((code0 | code1) === OutCode.INSIDE) {
      return { x0, y0, x1, y1 };
    }
    if ((code0 & code1) !== OutCode.INSIDE) {
      return null;
    }

    // Se corta el extremo que esté fuera contra el primer lado que lo excluye
    const outside = code0 !== OutCode.INSIDE ? code0 : code1;
    let x;
    let y;
    if (outside & OutCode.TOP) {
      x = x0 + ((x1 - x0) * (window.yMin - y0)) / (y1 - y0);
      y = window.yMin;
    } else if (outside & OutCode.BOTTOM) {
      x = x0 + ((x1 - x0) * (window.yMax - y0)) / (y1 - y0);
      y = window.yMax;
    } else if (outside & OutCode.RIGHT) {
      y = y0 + ((y1 - y0) * (window.xMax - x0)) / (x1 - x0);
      x = window.xMax;
    } else {
      y = y0 + ((y1 - y0) * (window.xMin - x0)) / (x1 - x0);
      x = window.xMin;
    }

    if (outside === code0) {
      x0 = x;
      y0 = y;
      code0 = outCode(x0, y0, window);
    } else {
      x1 = x;
      y1 = y;
      code1 = outCode(x1, y1, window);
    }
  }
}
