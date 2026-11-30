/**
 * Pruebas unitarias de los módulos de núcleo y filtros. Los valores
 * esperados se calcularon a mano con las fórmulas de docs/tecnicas.md,
 * no con el propio código bajo prueba.
 *
 * Uso: servir el proyecto por HTTP y abrir /tests/index.html.
 */
import { BorderMode, ImageBuffer } from '../src/core/ImageBuffer.js';
import { OperationStage, Pipeline } from '../src/core/Pipeline.js';
import {
  brightness,
  contrast,
  contrastFactor,
  grayscale,
  hsvToRgb,
  invert,
  posterize,
  rgbToHsv,
  saturation,
  sepia,
  threshold,
} from '../src/filters/color.js';

const results = [];

/**
 * Registra una prueba con nombre y resultado.
 *
 * @param {string} name Descripción de la prueba.
 * @param {() => boolean} check Devuelve true si la prueba pasa.
 */
function test(name, check) {
  try {
    results.push({ name, passed: check() === true });
  } catch (error) {
    results.push({ name: `${name} (${error.message})`, passed: false });
  }
}

/**
 * Crea un buffer de una fila a partir de una lista de píxeles RGBA.
 *
 * @param {number[][]} pixels Lista de [r, g, b, a].
 * @returns {ImageBuffer}
 */
function row(pixels) {
  return new ImageBuffer(pixels.length, 1, new Uint8ClampedArray(pixels.flat()));
}

/**
 * Lee todos los píxeles de un buffer como arreglos [r, g, b, a].
 *
 * @param {ImageBuffer} buffer
 * @returns {number[][]}
 */
function pixelsOf(buffer) {
  const pixels = [];
  for (let i = 0; i < buffer.data.length; i += 4) {
    pixels.push(Array.from(buffer.data.subarray(i, i + 4)));
  }
  return pixels;
}

/**
 * Compara dos listas de píxeles.
 *
 * @param {number[][]} actual
 * @param {number[][]} expected
 * @returns {boolean}
 */
function samePixels(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

// --- ImageBuffer -------------------------------------------------------------

test('ImageBuffer: setPixel acota y redondea', () => {
  const buffer = new ImageBuffer(2, 2);
  buffer.setPixel(1, 1, 300, -5, 12.6, 128);
  const { r, g, b, a } = buffer.getPixel(1, 1);
  return r === 255 && g === 0 && b === 13 && a === 128;
});

test('ImageBuffer: índice (y·ancho + x)·4', () => new ImageBuffer(3, 2).indexOf(2, 1) === 20);

test('ImageBuffer: borde clamp repite el píxel del borde', () => {
  const buffer = row([[10, 0, 0, 255], [20, 0, 0, 255]]);
  return buffer.getPixel(-5, 0).r === 10 && buffer.getPixel(9, 3).r === 20;
});

test('ImageBuffer: borde transparente devuelve (0,0,0,0)', () => {
  const buffer = row([[10, 10, 10, 255]]);
  buffer.borderMode = BorderMode.TRANSPARENT;
  return buffer.getPixel(1, 0).a === 0;
});

test('ImageBuffer: clone es copia profunda', () => {
  const original = row([[1, 2, 3, 255]]);
  const copy = original.clone();
  copy.setPixel(0, 0, 9, 9, 9);
  return original.getPixel(0, 0).r === 1;
});

// --- Filtros de color --------------------------------------------------------

const RED = [255, 0, 0, 255];

test('Grises BT.601 de rojo puro: 0.299·255 = 76.2 → 76', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'bt601' })), [[76, 76, 76, 255]]));

test('Grises BT.709 de rojo puro: 0.2126·255 = 54.2 → 54', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'bt709' })), [[54, 54, 54, 255]]));

test('Grises promedio de rojo puro: 255/3 = 85', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'average' })), [[85, 85, 85, 255]]));

test('Grises: el promedio iguala azul y verde puros, BT.601 no', () => {
  const pair = row([[0, 0, 255, 255], [0, 255, 0, 255]]);
  const [blueAvg, greenAvg] = pixelsOf(grayscale(pair, { standard: 'average' }));
  const [blue601, green601] = pixelsOf(grayscale(pair, { standard: 'bt601' }));
  return blueAvg[0] === greenAvg[0] && blue601[0] === 29 && green601[0] === 150;
});

test('Sepia de (10,20,30) → (25,22,17)', () =>
  samePixels(pixelsOf(sepia(row([[10, 20, 30, 255]]))), [[25, 22, 17, 255]]));

test('Sepia de blanco se acota: (344.5, 306.8, 238.9) → (255,255,239)', () =>
  samePixels(pixelsOf(sepia(row([[255, 255, 255, 255]]))), [[255, 255, 239, 255]]));

test('Negativo: 255 − C, alfa intacto', () =>
  samePixels(pixelsOf(invert(row([[0, 128, 255, 90]]))), [[255, 127, 0, 90]]));

test('Brillo +50 acota en 255 y −50 en 0', () =>
  samePixels(pixelsOf(brightness(row([[10, 220, 30, 255]]), { amount: 50 })), [[60, 255, 80, 255]]) &&
  samePixels(pixelsOf(brightness(row([[30, 100, 0, 255]]), { amount: -50 })), [[0, 50, 0, 255]]));

test('Contraste: F(0) = 1, F(−255) = 0, F(255) = 129.5', () =>
  contrastFactor(0) === 1 && contrastFactor(-255) === 0 && Math.abs(contrastFactor(255) - 129.5) < 1e-9);

test('Contraste 0 es la identidad', () =>
  samePixels(pixelsOf(contrast(row([[12, 128, 250, 255]]), { amount: 0 })), [[12, 128, 250, 255]]));

test('Contraste −255 lleva todo a gris medio 128', () =>
  samePixels(pixelsOf(contrast(row([[0, 77, 255, 255]]), { amount: -255 })), [[128, 128, 128, 255]]));

test('Umbral 128: gris 128 → blanco, gris 127 → negro', () =>
  samePixels(
    pixelsOf(threshold(row([[128, 128, 128, 255], [127, 127, 127, 255]]), { level: 128 })),
    [[255, 255, 255, 255], [0, 0, 0, 255]],
  ));

test('Posterización a 2 niveles: 127 → 0, 128 → 255', () =>
  samePixels(pixelsOf(posterize(row([[127, 128, 0, 255]]), { levels: 2 })), [[0, 255, 0, 255]]));

test('Posterización a 256 niveles es la identidad', () =>
  samePixels(pixelsOf(posterize(row([[3, 141, 254, 255]]), { levels: 256 })), [[3, 141, 254, 255]]));

test('RGB→HSV: rojo, verde, azul y gris', () => {
  const red = rgbToHsv(255, 0, 0);
  const green = rgbToHsv(0, 255, 0);
  const blue = rgbToHsv(0, 0, 255);
  const gray = rgbToHsv(128, 128, 128);
  return red.h === 0 && red.s === 1 && red.v === 1 &&
    green.h === 120 && blue.h === 240 && gray.s === 0;
});

test('RGB→HSV→RGB recupera el color original', () => {
  const colors = [[255, 0, 0], [12, 200, 77], [250, 128, 3], [90, 90, 91], [0, 0, 0], [201, 13, 180]];
  return colors.every(([r, g, b]) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    const back = hsvToRgb(h, s, v);
    return Math.round(back.r) === r && Math.round(back.g) === g && Math.round(back.b) === b;
  });
});

test('Saturación −100 % deja R = G = B = V', () =>
  samePixels(pixelsOf(saturation(row([[200, 100, 50, 255]]), { amount: -100 })), [[200, 200, 200, 255]]));

test('Saturación 0 % es la identidad', () =>
  samePixels(pixelsOf(saturation(row([[200, 100, 50, 255]]), { amount: 0 })), [[200, 100, 50, 255]]));

test('Saturación +100 % de (200,150,100): S 0.5 → 1, resultado (200,100,0)', () =>
  samePixels(pixelsOf(saturation(row([[200, 150, 100, 255]]), { amount: 100 })), [[200, 100, 0, 255]]));

test('Los filtros son puros: no modifican su entrada', () => {
  const input = row([[10, 20, 30, 255]]);
  [grayscale, sepia, invert].forEach((filter) => filter(input, {}));
  brightness(input, { amount: 90 });
  saturation(input, { amount: 50 });
  return samePixels(pixelsOf(input), [[10, 20, 30, 255]]);
});

// --- Pipeline ------------------------------------------------------------------

test('Pipeline: sin operaciones devuelve una copia, no el original', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[1, 2, 3, 255]]));
  const result = pipeline.apply();
  return result !== pipeline.source && samePixels(pixelsOf(result), [[1, 2, 3, 255]]);
});

test('Pipeline: la imagen original nunca se modifica', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[10, 20, 30, 255]]));
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  pipeline.apply();
  return samePixels(pixelsOf(pipeline.source), [[10, 20, 30, 255]]);
});

test('Pipeline: las geométricas se aplican antes aunque se agreguen después', () => {
  const calls = [];
  const spy = (name) => (buffer) => {
    calls.push(name);
    return buffer;
  };
  const pipeline = new Pipeline();
  pipeline.setSource(row([[0, 0, 0, 255]]));
  pipeline.addOperation({ type: 'a', params: {}, fn: spy('color-1'), stage: OperationStage.PIXEL });
  pipeline.addOperation({ type: 'b', params: {}, fn: spy('geometria'), stage: OperationStage.GEOMETRY });
  pipeline.addOperation({ type: 'c', params: {}, fn: spy('color-2'), stage: OperationStage.PIXEL });
  pipeline.apply();
  return calls.join(',') === 'geometria,color-1,color-2';
});

test('Pipeline: el orden de inserción se respeta entre operaciones de color', () => {
  const pixel = [[100, 100, 100, 255]];
  const build = (first, second) => {
    const pipeline = new Pipeline();
    pipeline.setSource(row(pixel));
    pipeline.addOperation({ ...first, stage: OperationStage.PIXEL });
    pipeline.addOperation({ ...second, stage: OperationStage.PIXEL });
    return pixelsOf(pipeline.apply())[0][0];
  };
  const bright = { type: 'brightness', params: { amount: 200 }, fn: brightness };
  const negative = { type: 'invert', params: {}, fn: invert };
  // brillo y luego negativo: 255 − 255 = 0;  negativo y luego brillo: 155 + 200 → 255
  return build(bright, negative) === 0 && build(negative, bright) === 255;
});

test('Pipeline: updateOperation conserva la posición y quitar restituye el original', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[100, 100, 100, 255]]));
  const id = pipeline.addOperation({ type: 'brightness', params: { amount: 10 }, fn: brightness, stage: OperationStage.PIXEL });
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  pipeline.updateOperation(id, { amount: 50 });
  const updated = pixelsOf(pipeline.apply())[0][0] === 105;
  pipeline.clear();
  return updated && pipeline.orderedOperations()[0] === undefined &&
    samePixels(pixelsOf(pipeline.apply()), [[100, 100, 100, 255]]);
});

// --- No destructividad: ida y vuelta ----------------------------------------

/**
 * Buffer de 64×64 con ruido pseudoaleatorio reproducible y alfa variable:
 * 4096 colores distintos, incluidos valores extremos que se acotan.
 *
 * @returns {ImageBuffer}
 */
function noise() {
  const buffer = new ImageBuffer(64, 64);
  let seed = 7;
  for (let i = 0; i < buffer.data.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    buffer.data[i] = seed >>> 24;
  }
  return buffer;
}

/**
 * Lleva un parámetro a un valor extremo, recalcula, lo devuelve a su
 * neutro y compara el resultado con la imagen original byte a byte.
 *
 * @param {string} type Tipo de operación.
 * @param {Function} fn Filtro.
 * @param {string} param Nombre del parámetro.
 * @param {number[]} path Valores sucesivos del parámetro; el último es el neutro.
 * @returns {boolean}
 */
function roundTrip(type, fn, param, path) {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const id = pipeline.addOperation({ type, params: { [param]: path[0] }, fn, stage: OperationStage.PIXEL });
  for (const value of path) {
    pipeline.updateOperation(id, { [param]: value });
    pipeline.apply();
  }
  const result = pipeline.apply();
  return result.data.every((value, i) => value === pipeline.source.data[i]);
}

test('Ida y vuelta: brillo +200 → −120 → 0 recupera el original exacto', () =>
  roundTrip('brightness', brightness, 'amount', [200, -120, 0]));

test('Ida y vuelta: contraste +200 → −255 → 0 recupera el original exacto', () =>
  roundTrip('contrast', contrast, 'amount', [200, -255, 0]));

test('Ida y vuelta: saturación +100 → −100 → 0 recupera el original exacto', () =>
  roundTrip('saturation', saturation, 'amount', [100, -100, 0]));

test('Ida y vuelta: posterización 2 → 256 niveles recupera el original exacto', () =>
  roundTrip('posterize', posterize, 'levels', [2, 256]));

test('Ida y vuelta: quitar cinco operaciones encadenadas recupera el original exacto', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const ids = [
    pipeline.addOperation({ type: 'brightness', params: { amount: 180 }, fn: brightness, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'grayscale', params: { standard: 'average' }, fn: grayscale, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'sepia', params: {}, fn: sepia, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'threshold', params: { level: 90 }, fn: threshold, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL }),
  ];
  pipeline.apply();
  ids.forEach((id) => pipeline.removeOperation(id));
  const result = pipeline.apply();
  return result.data.every((value, i) => value === pipeline.source.data[i]);
});

// --- Reporte -----------------------------------------------------------------

const failed = results.filter((result) => !result.passed).length;
const lines = results.map(({ name, passed }) =>
  `<span class="${passed ? 'pass' : 'fail'}">${passed ? 'PASA ' : 'FALLA'}</span> ${name}`);
lines.push('', `${results.length - failed} de ${results.length} pruebas pasan.`);
document.getElementById('results').innerHTML = lines.join('\n');
