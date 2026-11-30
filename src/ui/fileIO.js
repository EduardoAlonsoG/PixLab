/**
 * Entrada y salida de archivos: selector de archivo, arrastrar y soltar,
 * validación y decodificación de la imagen, y exportación a PNG o JPG.
 */

/** Tipos MIME de imagen aceptados. */
export const ACCEPTED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

/** Tamaño máximo de archivo aceptado: 25 MiB. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Lado a partir del cual una imagen se considera costosa de procesar. */
export const LARGE_IMAGE_SIDE = 2000;

const BYTES_PER_KIB = 1024;

/**
 * Valida tipo y tamaño de un archivo antes de intentar decodificarlo.
 *
 * @param {File} file Archivo elegido por el usuario.
 * @returns {string|null} Mensaje de error, o null si el archivo es válido.
 */
export function validateImageFile(file) {
  if (!ACCEPTED_TYPES.has(file.type)) {
    return `Formato no admitido (${file.type || 'desconocido'}). Usa PNG, JPG, WebP, GIF o BMP.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `El archivo pesa ${formatBytes(file.size)}; el máximo es ${formatBytes(MAX_FILE_BYTES)}.`;
  }
  return null;
}

/**
 * Decodifica un archivo de imagen en un elemento <img> a resolución original.
 * Usa una URL de objeto temporal que se libera al terminar la decodificación.
 *
 * @param {File} file Archivo de imagen ya validado.
 * @returns {Promise<HTMLImageElement>} Imagen decodificada.
 */
export async function loadImageElement(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error('No se pudo leer el archivo como imagen; puede estar dañado.');
  } finally {
    URL.revokeObjectURL(url);
  }
  if (image.naturalWidth === 0 || image.naturalHeight === 0) {
    throw new Error('La imagen no tiene dimensiones válidas.');
  }
  return image;
}

/**
 * Indica si una imagen supera LARGE_IMAGE_SIDE en alguno de sus lados.
 *
 * @param {number} width Ancho en píxeles.
 * @param {number} height Alto en píxeles.
 * @returns {boolean}
 */
export function isLargeImage(width, height) {
  return Math.max(width, height) > LARGE_IMAGE_SIDE;
}

/**
 * Formatea una cantidad de bytes en B, KB o MB legibles.
 *
 * @param {number} bytes Cantidad de bytes.
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (bytes < BYTES_PER_KIB) {
    return `${bytes} B`;
  }
  if (bytes < BYTES_PER_KIB ** 2) {
    return `${(bytes / BYTES_PER_KIB).toFixed(1)} KB`;
  }
  return `${(bytes / BYTES_PER_KIB ** 2).toFixed(1)} MB`;
}

/**
 * Conecta un botón con un <input type="file"> oculto. El botón abre el
 * diálogo; al elegir un archivo se invoca `onFile`.
 *
 * @param {HTMLButtonElement} trigger Botón visible.
 * @param {HTMLInputElement} input Selector de archivo oculto.
 * @param {(file: File) => void} onFile Callback con el archivo elegido.
 */
export function bindFilePicker(trigger, input, onFile) {
  trigger.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const [file] = input.files;
    // Se limpia para que volver a elegir el mismo archivo dispare 'change'
    input.value = '';
    if (file) {
      onFile(file);
    }
  });
}

/**
 * Convierte un elemento en zona para arrastrar y soltar archivos.
 * Mientras se arrastra un archivo encima, el elemento recibe la clase
 * `is-dragover`. Al soltar, se invoca `onFile` con el primer archivo.
 *
 * También bloquea el comportamiento por omisión del navegador fuera de la
 * zona, que abriría la imagen en la pestaña y descartaría la aplicación.
 *
 * @param {HTMLElement} zone Elemento que acepta archivos.
 * @param {(file: File) => void} onFile Callback con el archivo soltado.
 */
export function bindDropZone(zone, onFile) {
  const carriesFiles = (event) => event.dataTransfer?.types.includes('Files');

  window.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = zone.contains(event.target) ? 'copy' : 'none';
  });
  window.addEventListener('drop', (event) => {
    if (carriesFiles(event)) {
      event.preventDefault();
    }
  });

  zone.addEventListener('dragenter', (event) => {
    if (carriesFiles(event)) {
      zone.classList.add('is-dragover');
    }
  });
  zone.addEventListener('dragleave', (event) => {
    // dragleave también se dispara al pasar a un hijo; solo cuenta salir de la zona
    if (!zone.contains(event.relatedTarget)) {
      zone.classList.remove('is-dragover');
    }
  });
  zone.addEventListener('drop', (event) => {
    zone.classList.remove('is-dragover');
    const [file] = event.dataTransfer.files;
    if (file) {
      onFile(file);
    }
  });
}

/** Formatos de exportación: tipo MIME y extensión del archivo. */
export const ExportFormat = Object.freeze({
  PNG: Object.freeze({ type: 'image/png', extension: 'png' }),
  JPEG: Object.freeze({ type: 'image/jpeg', extension: 'jpg' }),
});

/**
 * Codifica un buffer en el formato indicado y lo descarga. El buffer se
 * vuelca 1:1 en un canvas temporal y el navegador lo codifica con
 * toBlob; la calidad solo aplica a formatos con pérdida (JPG).
 *
 * @param {import('../core/ImageBuffer.js').ImageBuffer} buffer Imagen a exportar.
 * @param {object} options
 * @param {{type: string, extension: string}} options.format Uno de ExportFormat.
 * @param {number} [options.quality] Calidad de compresión en [0, 1].
 * @param {string} options.baseName Nombre del archivo sin extensión.
 * @returns {Promise<Blob>} Archivo generado.
 */
export async function exportImage(buffer, { format, quality, baseName }) {
  const canvas = document.createElement('canvas');
  canvas.width = buffer.width;
  canvas.height = buffer.height;
  canvas.getContext('2d').putImageData(buffer.toImageData(), 0, 0);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('El navegador no pudo codificar la imagen.'))),
      format.type,
      quality,
    );
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseName}.${format.extension}`;
  link.click();
  // Se libera después de que el navegador inicie la descarga
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return blob;
}
