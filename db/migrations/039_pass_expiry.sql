-- 039_pass_expiry.sql: hasta cuándo cubre el pase de pago único.
--
-- plan_expires_at sigue siendo el vencimiento efectivo de la cuenta: el mayor
-- entre lo que cubre su suscripción y lo que cubre su pase. Con una sola fecha
-- no se podía saber qué parte la puso un pase, y la renovación fallida o la
-- baja de una suscripción anual podía borrar el año pagado aparte.
-- NULL = sin pase registrado. Las filas con vencimiento y sin suscripción son
-- pases anteriores a esta columna: el worker los reconoce sin rellenarlos.
-- Una fila con suscripción y pase a la vez no se distingue de un suscriptor
-- normal: antes del deploy, comparar en Stripe las que vencen después del
-- periodo de su suscripción y anotar su pass_expires_at a mano.
-- Aplicar antes de desplegar el worker; sin la columna (42703) el worker
-- deduce la fecha del pase como antes.
--
-- schema_locked: desbloquear lecta_user_plan, migrar y volver a bloquear.

ALTER TABLE lecta_user_plan
  ADD COLUMN IF NOT EXISTS pass_expires_at INT8;
