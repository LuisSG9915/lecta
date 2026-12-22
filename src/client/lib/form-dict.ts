// Diccionario indexado por palabras del libro, sin prototipo. En un objeto
// normal, `dict["constructor"]` devuelve la función de Object cuando la palabra
// no está: el análisis lanzaba y el capítulo no abría. `JSON.parse` y el spread
// (`{ ...dict }`) devuelven objetos normales: hay que volver a envolverlos.
export function formDict<T>(source?: Record<string, T> | null): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, source);
}
