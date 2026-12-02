-- 037_kindle_prefs_theme.sql: fondo del portal Kindle por cuenta.
--
-- 'normal' (papel) o 'inverted' (fondo negro, para Kindles sin modo oscuro).
-- El worker tolera la columna ausente (42703): migración y deploy pueden ir
-- en cualquier orden; sin ella el fondo cae a la cookie `lecta_k_invert`.
ALTER TABLE lecta_kindle_prefs ADD COLUMN IF NOT EXISTS theme STRING NOT NULL DEFAULT 'normal';
