/**
 * Modelos paramétricos de curvas: Hermite cúbica, Catmull-Rom (un caso
 * particular de Hermite que interpola) y Bézier (que aproxima).
 *
 * Los puntos de control son pares [x, y]. Para la curva de tono, las x
 * están ordenadas de forma creciente.
 */

/**
 * @typedef {[number, number]} ControlPoint Punto de control [x, y].
 */

/**
 * Funciones base de Hermite evaluadas en t ∈ [0, 1].
 *
 * Fórmulas:
 *   h00(t) =  2t³ − 3t² + 1      (peso de P0)
 *   h10(t) =   t³ − 2t² + t      (peso de la tangente m0)
 *   h01(t) = −2t³ + 3t²          (peso de P1)
 *   h11(t) =   t³ −  t²          (peso de la tangente m1)
 *
 * @param {number} t
 * @returns {[number, number, number, number]} [h00, h10, h01, h11]
 */
export function hermiteBasis(t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2];
}

/**
 * Curva de Hermite cúbica entre P0 y P1 con tangentes m0 y m1: pasa por
 * ambos extremos con las pendientes indicadas.
 *
 * Fórmula: P(t) = h00·P0 + h10·m0 + h01·P1 + h11·m1
 *
 * @param {number} p0 Valor en t = 0.
 * @param {number} p1 Valor en t = 1.
 * @param {number} m0 Tangente en t = 0 (derivada respecto a t).
 * @param {number} m1 Tangente en t = 1.
 * @param {number} t Parámetro en [0, 1].
 * @returns {number}
 */
export function hermite(p0, p1, m0, m1, t) {
  const [h00, h10, h01, h11] = hermiteBasis(t);
  return h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1;
}

/**
 * Pendientes de Catmull-Rom en cada punto: diferencias centrales entre los
 * vecinos; en los extremos, la diferencia hacia el único vecino.
 *
 * Fórmula: mᵢ = (yᵢ₊₁ − yᵢ₋₁) / (xᵢ₊₁ − xᵢ₋₁)
 * Con puntos equiespaciados equivale a mᵢ = (Pᵢ₊₁ − Pᵢ₋₁) / 2 en el
 * parámetro uniforme.
 *
 * @param {ControlPoint[]} points Puntos ordenados por x (al menos 2).
 * @returns {number[]} Pendiente dy/dx en cada punto.
 */
export function catmullRomSlopes(points) {
  const last = points.length - 1;
  return points.map((_, i) => {
    const [xa, ya] = points[Math.max(0, i - 1)];
    const [xb, yb] = points[Math.min(last, i + 1)];
    return (yb - ya) / (xb - xa);
  });
}

/**
 * Evalúa en x la spline de Catmull-Rom que pasa por los puntos de
 * control: localiza el segmento [xᵢ, xᵢ₊₁] que contiene x y aplica Hermite
 * con las pendientes de Catmull-Rom.
 *
 * Fórmulas, con Δx = xᵢ₊₁ − xᵢ y t = (x − xᵢ) / Δx:
 *   y(x) = h00·yᵢ + h10·Δx·mᵢ + h01·yᵢ₊₁ + h11·Δx·mᵢ₊₁
 * (las pendientes se multiplican por Δx porque Hermite usa la derivada
 * respecto a t, y dy/dt = dy/dx · Δx).
 *
 * Es una spline interpolante: y(xᵢ) = yᵢ en cada punto de control.
 *
 * @param {ControlPoint[]} points Puntos ordenados por x.
 * @param {number[]} slopes Pendientes de catmullRomSlopes(points).
 * @param {number} x Abscisa dentro de [x₀, xₙ].
 * @returns {number} Ordenada, sin acotar (puede sobrepasar el rango de los puntos).
 */
export function evaluateCatmullRom(points, slopes, x) {
  let i = 0;
  while (i < points.length - 2 && x > points[i + 1][0]) {
    i++;
  }
  const [x0, y0] = points[i];
  const [x1, y1] = points[i + 1];
  const dx = x1 - x0;
  const t = (x - x0) / dx;
  return hermite(y0, y1, slopes[i] * dx, slopes[i + 1] * dx, t);
}

/**
 * Punto de la curva de Bézier de grado n con el algoritmo de de Casteljau:
 * se interpola linealmente entre puntos de control consecutivos, n veces,
 * hasta que queda uno solo.
 *
 * Fórmula de cada nivel: Pᵢ⁽ʳ⁾(t) = (1 − t)·Pᵢ⁽ʳ⁻¹⁾ + t·Pᵢ₊₁⁽ʳ⁻¹⁾
 *
 * Equivale a la forma de Bernstein B(t) = Σ C(n, i)·(1 − t)ⁿ⁻ⁱ·tⁱ·Pᵢ; con
 * 4 puntos es la cúbica:
 *   B(t) = (1−t)³·P0 + 3(1−t)²t·P1 + 3(1−t)t²·P2 + t³·P3
 *
 * La curva pasa por el primer y el último punto, pero solo se acerca a los
 * intermedios: es una curva que aproxima.
 *
 * @param {ControlPoint[]} points Polígono de control.
 * @param {number} t Parámetro en [0, 1].
 * @returns {ControlPoint}
 */
export function bezierPoint(points, t) {
  const level = points.map(([x, y]) => [x, y]);
  for (let r = level.length - 1; r > 0; r--) {
    for (let i = 0; i < r; i++) {
      level[i][0] = (1 - t) * level[i][0] + t * level[i + 1][0];
      level[i][1] = (1 - t) * level[i][1] + t * level[i + 1][1];
    }
  }
  return level[0];
}
