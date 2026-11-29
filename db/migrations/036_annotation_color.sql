-- 036_annotation_color.sql: el tono del pasaje subrayado viaja entre
-- dispositivos.
--
-- El cliente guarda `color` («amber», «salvia», «dario») en cada pasaje, pero
-- la tabla no lo tenía: al sincronizar, la fila remota llegaba sin tono. NULL
-- = sin tono elegido (marcadores y filas de clientes viejos). El worker tolera
-- la columna ausente (42703): migración y deploy pueden ir en cualquier orden.
ALTER TABLE lecta_user_annotations ADD COLUMN IF NOT EXISTS color STRING;
