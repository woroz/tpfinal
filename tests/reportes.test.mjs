import assert from 'node:assert/strict'
import test from 'node:test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

Object.assign(process.env, {
  PORT: '3000', NODE_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
  JWT_SECRET: 'clave-de-prueba', JWT_REFRESH_SECRET: 'clave-refresco-prueba',
  GROQ_API_KEY: 'prueba', GROQ_MODEL: 'prueba', GROQ_RESUMEN_MODEL: 'prueba', CRON_SECRET: 'prueba',
})

const dist = resolve(process.env.REPORTES_TEST_DIST || 'dist')
const modulo = (ruta) => import(pathToFileURL(resolve(dist, ruta)).href)
const [{ default: express }, { default: jwt }, { prisma }, { default: rutas }, { errorMiddleware }] = await Promise.all([
  import('express'), import('jsonwebtoken'), modulo('utils/prisma.js'), modulo('routes/reporteRoutes.js'),
  modulo('middlewares/errorMiddleware.js'),
])

test('solo guarda reportes de un profesor con reserva confirmada del alumno autenticado', async (t) => {
  const alumno = '11111111-1111-4111-8111-111111111111'
  const otroAlumno = '22222222-2222-4222-8222-222222222222'
  const profesor = '33333333-3333-4333-8333-333333333333'
  const otroProfesor = '44444444-4444-4444-8444-444444444444'
  const inscripciones = [{ alumno, profesor, estado: 'confirmada' }]
  const reportes = []
  const originales = {
    usuario: prisma.usuario.findUnique,
    inscripcion: prisma.inscripcion.findFirst,
    reporte: prisma.reporte.create,
  }
  t.after(() => {
    prisma.usuario.findUnique = originales.usuario
    prisma.inscripcion.findFirst = originales.inscripcion
    prisma.reporte.create = originales.reporte
  })
  prisma.usuario.findUnique = async ({ where }) => ({ id_usuario: where.id_usuario, rol: 'alumno', bloqueado: false })
  prisma.inscripcion.findFirst = async ({ where }) => inscripciones.find((inscripcion) =>
    inscripcion.estado === where.estado &&
    inscripcion.alumno === where.alumno.id_usuario &&
    inscripcion.profesor === where.clase.profesor.id_usuario
  ) || null
  prisma.reporte.create = async ({ data }) => {
    const reporte = { id_reporte: 'reporte', ...data }
    reportes.push(reporte)
    return reporte
  }

  const app = express()
  app.use(express.json())
  app.use('/reportes', rutas)
  app.use(errorMiddleware)
  const servidor = await new Promise((resolveServidor) => {
    const instancia = app.listen(0, '127.0.0.1', () => resolveServidor(instancia))
  })
  t.after(() => new Promise((resolveCierre, reject) => servidor.close((error) => error ? reject(error) : resolveCierre())))
  const enviar = (idAlumno, idProfesor) => fetch(`http://127.0.0.1:${servidor.address().port}/reportes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt.sign({ id_usuario: idAlumno, rol: 'alumno' }, process.env.JWT_SECRET)}`,
    },
    body: JSON.stringify({ id_usuario_reportado: idProfesor, motivo: 'Otro motivo' }),
  })

  for (const [idAlumno, idProfesor] of [[otroAlumno, profesor], [alumno, otroProfesor]]) {
    const respuesta = await enviar(idAlumno, idProfesor)
    assert.equal(respuesta.status, 403)
    assert.match((await respuesta.json()).message, /reserva confirmada/)
  }
  for (const estado of ['pendiente_pago', 'cancelada']) {
    inscripciones[0].estado = estado
    assert.equal((await enviar(alumno, profesor)).status, 403)
  }
  assert.equal(reportes.length, 0)
  inscripciones[0].estado = 'confirmada'
  const respuesta = await enviar(alumno, profesor)
  assert.equal(respuesta.status, 201)
  assert.equal((await respuesta.json()).nuevoReporte.id_reporte, 'reporte')
  assert.deepEqual(reportes[0], {
    id_reporte: 'reporte', id_usuario_reportante: alumno, id_usuario_reportado: profesor,
    motivo: 'Otro motivo', estado: 'PENDIENTE',
  })
})
