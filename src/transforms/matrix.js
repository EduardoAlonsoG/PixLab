/**
 * Álgebra de matrices homogéneas 3x3 para transformaciones del plano.
 *
 * Coordenadas homogéneas: el punto (x, y) se representa como el vector
 * columna (x, y, 1). Así, la traslación, que no es lineal en 2D, se vuelve
 * un producto de matrices igual que la rotación o el escalado, y cualquier
 * secuencia de transformaciones se compone en una sola matriz.
 *
 * Representación: arreglo de 9 números en orden por filas.
 *
 *   [m0 m1 m2]
 *   [m3 m4 m5]   →   [m0, m1, m2, m3, m4, m5, m6, m7, m8]
 *   [m6 m7 m8]
 *
 * Sistema de coordenadas del canvas: origen en la esquina superior
 * izquierda y eje y hacia abajo. Por eso un ángulo positivo en rotate()
 * gira en sentido horario en pantalla.
 */

/** Por debajo de este valor absoluto, el determinante se considera nulo. */
const SINGULAR_EPSILON = 1e-12;

const DEGREES_PER_HALF_TURN = 180;

/**
 * Matriz identidad: deja todo punto sin cambios.
 *
 * @returns {number[]}
 */
export function identity() {
  return [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

/**
 * Matriz de traslación.
 *
 *   [1  0  tx]
 *   [0  1  ty]
 *   [0  0  1 ]
 *
 * @param {number} tx Desplazamiento en x.
 * @param {number} ty Desplazamiento en y.
 * @returns {number[]}
 */
export function translate(tx, ty) {
  return [1, 0, tx, 0, 1, ty, 0, 0, 1];
}

/**
 * Matriz de escalado respecto al origen. Un factor negativo produce una
 * reflexión: scale(−1, 1) refleja horizontalmente y scale(1, −1) verticalmente.
 *
 *   [sx  0   0]
 *   [0   sy  0]
 *   [0   0   1]
 *
 * @param {number} sx Factor en x.
 * @param {number} sy Factor en y.
 * @returns {number[]}
 */
export function scale(sx, sy) {
  return [sx, 0, 0, 0, sy, 0, 0, 0, 1];
}

/**
 * Matriz de rotación respecto al origen.
 *
 *   [cos θ  −sin θ  0]
 *   [sin θ   cos θ  0]
 *   [0       0      1]
 *
 * @param {number} theta Ángulo en radianes.
 * @returns {number[]}
 */
export function rotate(theta) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return [cos, -sin, 0, sin, cos, 0, 0, 0, 1];
}

/**
 * Matriz de sesgado (cizalla): desplaza x proporcionalmente a y, y
 * viceversa. Convierte rectángulos en paralelogramos.
 *
 *   [1    shx  0]        x' = x + shx·y
 *   [shy  1    0]        y' = y + shy·x
 *   [0    0    1]
 *
 * @param {number} shx Sesgado horizontal.
 * @param {number} shy Sesgado vertical.
 * @returns {number[]}
 */
export function shear(shx, shy) {
  return [1, shx, 0, shy, 1, 0, 0, 0, 1];
}

/**
 * Producto de matrices C = A · B. Aplicar C a un punto equivale a aplicar
 * primero B y después A.
 *
 * Fórmula: C[i][j] = Σₖ A[i][k] · B[k][j]
 *
 * @param {number[]} a Matriz izquierda.
 * @param {number[]} b Matriz derecha.
 * @returns {number[]}
 */
export function multiply(a, b) {
  const result = new Array(9);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      result[row * 3 + col] =
        a[row * 3] * b[col] +
        a[row * 3 + 1] * b[3 + col] +
        a[row * 3 + 2] * b[6 + col];
    }
  }
  return result;
}

/**
 * Composición de varias transformaciones: compose(A, B, C) = A · B · C.
 * La última matriz es la primera que actúa sobre el punto.
 *
 * @param {...number[]} matrices Matrices en orden de escritura.
 * @returns {number[]}
 */
export function compose(...matrices) {
  return matrices.reduce((accumulated, matrix) => multiply(accumulated, matrix), identity());
}

/**
 * Determinante por la regla de Sarrus. Es el factor por el que la
 * transformación multiplica las áreas; si vale 0, la matriz aplasta el
 * plano y no tiene inversa.
 *
 * @param {number[]} m Matriz 3x3.
 * @returns {number}
 */
export function determinant(m) {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

/**
 * Matriz inversa por el método de la adjunta.
 *
 * Fórmula: M⁻¹ = adj(M) / det(M), donde adj(M) es la transpuesta de la
 * matriz de cofactores.
 *
 * @param {number[]} m Matriz 3x3 invertible.
 * @returns {number[]}
 * @throws {RangeError} Si la matriz es singular (det ≈ 0).
 */
export function invert(m) {
  const det = determinant(m);
  if (Math.abs(det) < SINGULAR_EPSILON) {
    throw new RangeError('La transformación no es invertible: aplasta la imagen a una línea.');
  }
  const inverseDet = 1 / det;
  return [
    (m[4] * m[8] - m[5] * m[7]) * inverseDet,
    (m[2] * m[7] - m[1] * m[8]) * inverseDet,
    (m[1] * m[5] - m[2] * m[4]) * inverseDet,
    (m[5] * m[6] - m[3] * m[8]) * inverseDet,
    (m[0] * m[8] - m[2] * m[6]) * inverseDet,
    (m[2] * m[3] - m[0] * m[5]) * inverseDet,
    (m[3] * m[7] - m[4] * m[6]) * inverseDet,
    (m[1] * m[6] - m[0] * m[7]) * inverseDet,
    (m[0] * m[4] - m[1] * m[3]) * inverseDet,
  ];
}

/**
 * Aplica la matriz al punto (x, y, 1) y regresa a coordenadas cartesianas
 * dividiendo entre la coordenada homogénea w. En una transformación afín
 * la última fila es [0 0 1] y w vale siempre 1.
 *
 * Fórmula: (x', y', w) = M · (x, y, 1);  resultado = (x'/w, y'/w)
 *
 * @param {number[]} m Matriz 3x3.
 * @param {number} x
 * @param {number} y
 * @returns {{x: number, y: number}}
 */
export function applyToPoint(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return {
    x: (m[0] * x + m[1] * y + m[2]) / w,
    y: (m[3] * x + m[4] * y + m[5]) / w,
  };
}

/**
 * Convierte grados a radianes.
 *
 * Fórmula: rad = grados · π / 180
 *
 * @param {number} degrees
 * @returns {number}
 */
export function degreesToRadians(degrees) {
  return (degrees * Math.PI) / DEGREES_PER_HALF_TURN;
}
