// Bun trae un Worker global; Node y jsdom no. Sin quitarlo, el diccionario y la
// voz neural arrancan workers reales en vez del respaldo que cubren las pruebas.
Reflect.deleteProperty(globalThis, "Worker");
