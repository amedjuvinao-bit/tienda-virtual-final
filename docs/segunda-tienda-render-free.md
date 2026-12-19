# Segunda tienda en Render Free

`deploy/tienda-entrega-02.render.yaml` define una instalación independiente:
una API Docker con `plan: free`, un sitio estático y ningún disco persistente.
Ambos servicios usan `feature/entrega-tienda-gratis`, con despliegues automáticos
desactivados. Este archivo no gestiona los servicios de Rosa Boutique.

## Preparación y revisión

1. Crear una base MongoDB Atlas vacía llamada `tienda_entrega_02`, con un usuario
   limitado a esa base. La conexión debe incluir su nombre explícitamente.
2. Preparar credenciales propias de medios y de las integraciones que se vayan
   a activar. No copiar variables, usuarios ni conexiones de otra tienda.
3. Validar el Blueprint y obtener un plan con recursos nuevos. Confirmar el
   dominio asignado a la nueva API y corregir los dos destinos `/api/*` y
   `/uploads/*` del sitio estático antes de aprobar el plan.
4. Revisar que el plan solo cree esos dos servicios gratuitos y ningún disco.
   La planificación no equivale a aplicar el despliegue.

Render genera claves independientes para sesiones, enlaces, cifrado y respaldos.
Las variables `MONGO_URI`, `ADMIN_OWNER_USERNAME`, `ADMIN_OWNER_EMAIL` y
`ADMIN_OWNER_PASSWORD` se introducen únicamente en la configuración privada de
la nueva API. El usuario y el correo pertenecen al propietario inicial. La
contraseña debe cumplir la política del panel y no se comparte por chat ni Git.
Las credenciales de Cloudinary se proporcionan para la cuenta de esta tienda.

## Primer arranque sin consola de Render

Render Free no ofrece Shell. Por eso el comando Docker de esta instalación
ejecuta el instalador existente contra el identificador y la base fijados en el
Blueprint antes de iniciar el servidor HTTP. El instalador rechaza una base con
datos ajenos, necesita transacciones y comprueba los índices físicos.

Tras una instalación finalizada, repetir el comando solo verifica la instalación:
no reemplaza al propietario ni cambia productos, ajustes o contraseñas. Cualquier
error impide iniciar HTTP. Antes de arrancar la aplicación, el comando elimina
las tres variables `ADMIN_OWNER_*` de su entorno de proceso.

Cuando el arranque y el primer acceso estén comprobados, retirar también las
tres variables temporales del servicio en Render. El propietario cambia su
contraseña en su primer acceso y configura la tienda mediante el asistente.
La apertura pública requiere su confirmación después de completar los seis pasos.

## Archivos y conexiones

Los archivos creados en el sistema local son temporales y desaparecen al reiniciar
o entrar en reposo. Las imágenes nuevas deben almacenarse en Cloudinary. Las
copias que se quieran conservar se descargan a un destino externo; un directorio
local de respaldos no proporciona persistencia en Free.

El correo se prepara con Gmail API sobre HTTPS y autorización propia. Se debe
registrar el retorno `/api/admin/mail-settings/gmail/callback` del nuevo backend
en el cliente de Google correspondiente, conectar el remitente y comprobar un
envío antes de activar avisos. No usar SMTP 465/587 en Free.

Los servicios Free de un mismo workspace comparten la cuota mensual de horas.
También entran en reposo por inactividad; esta instalación no proporciona
disponibilidad continua. Mantener este entorno dentro de las cuotas gratuitas.

Referencias: [Render Free](https://render.com/docs/free),
[Blueprints](https://render.com/docs/blueprint-spec).
