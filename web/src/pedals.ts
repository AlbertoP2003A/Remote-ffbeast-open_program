/**
 * Porcentaje 0..100 para valores no negativos. Es el criterio de la página
 * Ejes y el que usa la vista Cockpit para los pedales.
 */
export function pedalPercent(value: number): number {
  return Math.max(0, Math.min(100, (value / 32767) * 100));
}

/**
 * Porcentaje del eje HID completo (-32767..+32767). Se usa en la calibración
 * de pedales, donde interesa ver el recorrido entero del eje.
 */
export function signedPercent(value: number): number {
  return Math.max(0, Math.min(100, ((value + 32767) / 65534) * 100));
}
