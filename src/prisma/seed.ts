import { prisma } from '../utils/prisma.js'
import { hashPassword } from '../utils/hash.js'
 
// Ejecutar con npm run seed solamente sobre una base de demostración.
// Las cuentas @mentorar.test usan la contraseña prueba123, que se restablece al ejecutar la seed.
// La presentación es el 9 de diciembre de 2026 a las 20:00 de Argentina (UTC-3).
// Ubicaciones de demostración en Neuquén, Cipolletti y Plottier.
// SEED_LAT y SEED_LNG desplazan el conjunto respecto de Neuquén capital.
const LAT = Number(process.env.SEED_LAT ?? -38.9516)
const LNG = Number(process.env.SEED_LNG ?? -68.0591)
 
const CONTRASENA = 'prueba123'
const DIAS_SEMANA = [0, 1, 2, 3, 4, 5, 6]
const INICIO_PRESENTACION = new Date('2026-12-09T20:00:00-03:00')
const FIN_PRESENTACION = new Date('2026-12-09T21:00:00-03:00')

async function completarPerfil(idUsuario: string, biografia: string, ubicacion?: { ciudad: string; provincia: string }) {
    const perfil = await prisma.perfil.findUnique({ where: { id_usuario: idUsuario } })
    const datos = {
        biografia: perfil?.biografia ?? biografia,
        ciudad: ubicacion?.ciudad ?? perfil?.ciudad ?? 'Neuquén',
        provincia: ubicacion?.provincia ?? perfil?.provincia ?? 'Neuquén',
        pais: perfil?.pais ?? 'Argentina'
    }
    await prisma.perfil.upsert({
        where: { id_usuario: idUsuario },
        update: datos,
        create: { id_usuario: idUsuario, visibilidad: 'publico', ...datos }
    })
}
 
async function crearProfesor(datos: {
    email: string
    nombre: string
    tarifa: number
    descripcion: string
    biografia: string
    desfaseLat: number
    desfaseLng: number
    ciudad: string
    provincia: string
    idsMaterias: string[]
    contrasena: string
}) {
    const existente = await prisma.usuario.findUnique({ where: { email: datos.email } })
    if (existente && existente.rol !== 'profesor') {
        throw new Error(`${datos.email} ya existe con otro rol`)
    }
    const usuario = await prisma.usuario.upsert({
        where: { email: datos.email },
        update: { nombre: datos.nombre, contrasena: datos.contrasena },
        create: { email: datos.email, nombre: datos.nombre, contrasena: datos.contrasena, rol: 'profesor' }
    })
 
    await completarPerfil(usuario.id_usuario, datos.biografia, { ciudad: datos.ciudad, provincia: datos.provincia })
 
    const ubicacion = {
        tarifa: datos.tarifa,
        descripcion: datos.descripcion,
        latitud_prof: LAT + datos.desfaseLat,
        longitud_prof: LNG + datos.desfaseLng
    }
    const profesor = await prisma.profesor.upsert({
        where: { id_usuario: usuario.id_usuario },
        update: ubicacion,
        create: { id_usuario: usuario.id_usuario, ...ubicacion }
    })
 
    if (datos.idsMaterias.length > 0) {
        await prisma.profesorMateria.createMany({
            data: datos.idsMaterias.map((id_materia) => ({ id_materia, id_profesor: profesor.id_profesor })),
            skipDuplicates: true
        })
    }
 
    // Cada materia tiene un rango propio todos los días de la semana.
    if (datos.idsMaterias.length > 0 && await prisma.disponibilidad.count({ where: { id_profesor: profesor.id_profesor } }) === 0) {
        await prisma.disponibilidad.createMany({
            data: DIAS_SEMANA.flatMap((diaSemana) =>
                datos.idsMaterias.map((id_materia, indice) => ({
                    id_profesor: profesor.id_profesor,
                    diaSemana,
                    minutoInicio: 540 + indice * 180,
                    minutoFin: 720 + indice * 180,
                    id_materia,
                    estado: true
                }))
            )
        })
    }
 
    return profesor
}

async function crearClaseFutura(idProfesor: string, idMateria: string, nombreMateria: string, precio: number) {
    const titulo = `Clase abierta de ${nombreMateria} (demo)`
    const existente = await prisma.clase.findFirst({
        where: { id_profesor: idProfesor, titulo, estado: 'disponible', fecha_hora_inicio: { gt: new Date() } }
    })
    if (existente) return

    const inicio = new Date()
    inicio.setDate(inicio.getDate() + 2)
    inicio.setHours(20, 0, 0, 0)
    const fin = new Date(inicio.getTime() + 60 * 60 * 1000)

    await prisma.clase.create({
        data: {
            id_profesor: idProfesor,
            id_materia: idMateria,
            titulo,
            tema: `Introducción a ${nombreMateria}`,
            contenido: `Clase de prueba para explorar la publicación y reserva de ${nombreMateria}.`,
            fecha_hora_inicio: inicio,
            fecha_hora_fin: fin,
            cupo_maximo: 3,
            precio,
            tipo: 'grupal',
            origen: 'profesor',
            estado: 'disponible'
        }
    })
}

async function crearClaseConAlumno(idProfesor: string, idAlumno: string, idMateria: string) {
    const titulo = 'Clase reservada para probar cambio de horario (demo)'
    let clase = await prisma.clase.findFirst({
        where: { id_profesor: idProfesor, titulo }
    })

    if (!clase) {
        const inicio = new Date()
        inicio.setDate(inicio.getDate() + 4)
        inicio.setHours(19, 0, 0, 0)
        const fin = new Date(inicio.getTime() + 60 * 60 * 1000)
        clase = await prisma.clase.create({
            data: {
                id_profesor: idProfesor,
                id_materia: idMateria,
                titulo,
                tema: 'Derivadas',
                contenido: 'Clase confirmada de prueba para cambiar el horario y avisar al alumno.',
                fecha_hora_inicio: inicio,
                fecha_hora_fin: fin,
                cupo_maximo: 1,
                precio: 0,
                tipo: 'individual',
                origen: 'reserva',
                estado: 'confirmada'
            }
        })
    }

    const inscripcionExistente = await prisma.inscripcion.findFirst({
        where: { id_clase: clase.id_clase, id_alumno: idAlumno }
    })
    if (!inscripcionExistente) {
        await prisma.inscripcion.create({
            data: {
                id_clase: clase.id_clase,
                id_alumno: idAlumno,
                estado: 'confirmada',
                asistio: false
            }
        })
    }
}

async function crearClasesParaVideollamada(idProfesor: string, idsAlumnos: string[], idMateria: string) {
    const ahora = new Date()
    const inicioPrueba = ahora >= new Date(INICIO_PRESENTACION.getTime() - 20 * 60_000) && ahora < FIN_PRESENTACION
        ? FIN_PRESENTACION
        : new Date(ahora.getTime() - 60_000)
    const finPrueba = new Date(Math.min(
        inicioPrueba.getTime() + 60 * 60_000,
        inicioPrueba < INICIO_PRESENTACION ? INICIO_PRESENTACION.getTime() - 10 * 60_000 : Infinity
    ))
    const clases = [
        { titulo: 'Videollamada de presentación (demo)', inicio: INICIO_PRESENTACION, fin: FIN_PRESENTACION },
        { titulo: 'Videollamada de prueba (demo)', inicio: inicioPrueba, fin: finPrueba }
    ]

    for (const datos of clases) {
        let clase = await prisma.clase.findFirst({
            where: {
                id_profesor: idProfesor,
                titulo: datos.titulo,
                estado: 'confirmada',
                ...(datos.titulo.includes('prueba')
                    ? { fecha_hora_fin: { gt: ahora } }
                    : { fecha_hora_inicio: datos.inicio })
            }
        })
        if (!clase) {
            clase = await prisma.clase.create({
                data: {
                    id_profesor: idProfesor,
                    id_materia: idMateria,
                    titulo: datos.titulo,
                    tema: 'Repaso de funciones',
                    contenido: 'Clase grupal de demostración para ingresar a la videollamada.',
                    fecha_hora_inicio: datos.inicio,
                    fecha_hora_fin: datos.fin,
                    cupo_maximo: idsAlumnos.length,
                    precio: 0,
                    tipo: 'grupal',
                    origen: 'profesor',
                    estado: 'confirmada'
                }
            })
        }
        for (const idAlumno of idsAlumnos) {
            const inscripcion = await prisma.inscripcion.findFirst({
                where: { id_clase: clase.id_clase, id_alumno: idAlumno }
            })
            if (!inscripcion) {
                await prisma.inscripcion.create({
                    data: { id_clase: clase.id_clase, id_alumno: idAlumno, estado: 'confirmada' }
                })
            } else if (inscripcion.estado !== 'confirmada') {
                await prisma.inscripcion.update({
                    where: { id_inscripcion: inscripcion.id_inscripcion },
                    data: { estado: 'confirmada', expiraEn: null }
                })
            }
        }
    }
}

async function crearAlumno(email: string, nombre: string, contrasena: string, biografia = 'Estudiante interesado en aprender con clases particulares.') {
    const existente = await prisma.usuario.findUnique({ where: { email } })
    if (existente && existente.rol !== 'alumno') {
        throw new Error(`${email} ya existe con otro rol`)
    }
    const usuario = await prisma.usuario.upsert({
        where: { email },
        update: { nombre, contrasena },
        create: { email, nombre, contrasena, rol: 'alumno' }
    })
 
    await completarPerfil(usuario.id_usuario, biografia)
 
    const datos = { nivel_educativo: 'Universitario', latitud_alum: LAT, longitud_alum: LNG }
    return prisma.alumno.upsert({
        where: { id_usuario: usuario.id_usuario },
        update: datos,
        create: { id_usuario: usuario.id_usuario, ...datos }
    })
}

async function crearAdmin(contrasena: string) {
    const existente = await prisma.usuario.findUnique({ where: { email: 'admin@mentorar.test' } })
    if (existente && existente.rol !== 'admin') {
        throw new Error('admin@mentorar.test ya existe con otro rol')
    }
    const usuario = await prisma.usuario.upsert({
        where: { email: 'admin@mentorar.test' },
        update: { nombre: 'Admin Demo', contrasena, rol: 'admin' },
        create: {
            email: 'admin@mentorar.test',
            nombre: 'Admin Demo',
            contrasena,
            rol: 'admin'
        }
    })
    await completarPerfil(usuario.id_usuario, 'Cuenta de administración para la presentación.')
    return usuario
}
 
// Una clase ya dada, pagada y con resena, para que el perfil, "Mis clases"
// (historial) y "Mis pagos" tengan algo que mostrar.
async function crearClaseDadaConResena(idProfesor: string, idAlumno: string, idMateria: string, precio: number) {
    const titulo = 'Clase de Matematica (demo)'
    const existente = await prisma.clase.findFirst({ where: { id_profesor: idProfesor, titulo } })
    if (existente) {
        return
    }
 
    const inicio = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    inicio.setMinutes(0, 0, 0)
    const fin = new Date(inicio.getTime() + 60 * 60 * 1000)
 
    const clase = await prisma.clase.create({
        data: {
            id_profesor: idProfesor,
            id_materia: idMateria,
            titulo,
            tema: 'Derivadas',
            fecha_hora_inicio: inicio,
            fecha_hora_fin: fin,
            cupo_maximo: 1,
            precio,
            tipo: 'individual',
            origen: 'reserva',
            estado: 'finalizada',
            profesorAsistio: true,
            profesorIngreso: inicio
        }
    })
 
    const inscripcion = await prisma.inscripcion.create({
        data: { id_clase: clase.id_clase, id_alumno: idAlumno, estado: 'confirmada', asistio: true }
    })
 
    await prisma.pago.create({
        data: {
            id_inscripcion: inscripcion.id_inscripcion,
            monto: precio,
            medioPago: 'mercadopago',
            estado: 'aprobado',
            id_mercadopago: 'demo-0001',
            fecha_pago: inicio
        }
    })
 
    await prisma.resena.create({
        data: {
            id_clase: clase.id_clase,
            id_alumno: idAlumno,
            id_profesor: idProfesor,
            puntaje: 5,
            comentario: 'Explica muy claro y con paciencia. Recomendado.'
        }
    })
}

async function crearClasesPruebaReclamos(idProfesor: string, idAlumno: string, idMateria: string) {
    const casos = [
        {
            titulo: 'Clase histórica con ambas asistencias (demo reclamo)',
            profesorAsistio: true,
            profesorIngreso: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
        },
        {
            titulo: 'Clase histórica con profesor ausente (demo reclamo)',
            profesorAsistio: false,
            profesorIngreso: null
        }
    ]

    for (const [indice, caso] of casos.entries()) {
        const inicio = new Date(Date.now() - (indice + 3) * 24 * 60 * 60 * 1000)
        inicio.setHours(16 + indice * 2, 0, 0, 0)
        const fin = new Date(inicio.getTime() + 60 * 60 * 1000)

        let clase = await prisma.clase.findFirst({
            where: { id_profesor: idProfesor, titulo: caso.titulo }
        })

        if (!clase) {
            clase = await prisma.clase.create({
                data: {
                    id_profesor: idProfesor,
                    id_materia: idMateria,
                    titulo: caso.titulo,
                    tema: 'Prueba de asistencia y reclamos',
                    contenido: 'Clase creada por la seed para probar el flujo de reclamos.',
                    fecha_hora_inicio: inicio,
                    fecha_hora_fin: fin,
                    cupo_maximo: 1,
                    precio: 0,
                    tipo: 'individual',
                    origen: 'reserva',
                    estado: 'finalizada',
                    profesorAsistio: caso.profesorAsistio,
                    profesorIngreso: caso.profesorIngreso
                }
            })
        }

        const inscripcion = await prisma.inscripcion.findFirst({
            where: { id_clase: clase.id_clase, id_alumno: idAlumno }
        })

        if (!inscripcion) {
            await prisma.inscripcion.create({
                data: {
                    id_clase: clase.id_clase,
                    id_alumno: idAlumno,
                    estado: 'confirmada',
                    asistio: true
                }
            })
        }
    }
}
 
const TRANSCRIPCION_DEMO = `Bueno, arrancamos. Hoy vamos a ver las tres leyes de Newton, que son la base de toda la dinámica. ¿Te acordás qué vimos la clase pasada? Exacto, cinemática: posición, velocidad y aceleración, pero sin preguntarnos por qué se mueven las cosas. Hoy justamente vemos el por qué.
Primera ley, la ley de inercia. Dice que un cuerpo se mantiene en reposo o en movimiento rectilíneo uniforme si la fuerza neta sobre él es cero. O sea, si nadie lo empuja, sigue haciendo lo que venía haciendo. El ejemplo típico es el colectivo que frena de golpe: vos seguís yendo para adelante porque tu cuerpo quiere mantener la velocidad que tenía. No es que algo te empuje hacia adelante, es inercia.
Segunda ley: la fuerza neta es igual a la masa por la aceleración, F igual a m por a. La fuerza se mide en newtons, y un newton es lo que necesitás para acelerar un kilo a un metro por segundo al cuadrado. Hagamos un ejercicio: tenés un carrito de 5 kilos y lo empujás con 20 newtons, sin rozamiento. ¿Cuánto acelera? Veinte dividido cinco, cuatro metros por segundo al cuadrado. Muy bien. Ahora, si hay rozamiento de 5 newtons, la fuerza neta es 15, entonces la aceleración es 3. Siempre primero sumá todas las fuerzas, con su signo, y después dividís por la masa. Ese es el error más común en los parciales: usar una sola fuerza en vez de la neta.
Tercera ley, acción y reacción. Si yo empujo la pared, la pared me empuja a mí con la misma fuerza pero en sentido contrario. Ojo, que esas dos fuerzas actúan sobre cuerpos distintos, por eso no se anulan. Cuando caminás, empujás el piso hacia atrás y el piso te empuja hacia adelante.
Para la próxima clase te dejo tres ejercicios de plano inclinado, que es donde se combinan las tres leyes y aparece la descomposición del peso en componentes. Tratá de hacer el diagrama de cuerpo libre antes de escribir cualquier ecuación. Y repasá trigonometría, seno y coseno, porque lo vamos a usar mucho. ¿Alguna duda? Perfecto, nos vemos el jueves.`

// Clase ya dada con transcripción, para probar el resumen con IA.
async function crearClaseConTranscripcion(idProfesor: string, idMateria: string, idsAlumnos: string[]) {
    const titulo = 'Clase de Física con transcripción (demo)'
    let clase = await prisma.clase.findFirst({ where: { id_profesor: idProfesor, titulo } })

    if (!clase) {
        const inicio = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
        inicio.setHours(18, 0, 0, 0)
        clase = await prisma.clase.create({
            data: {
                id_profesor: idProfesor,
                id_materia: idMateria,
                titulo,
                tema: 'Leyes de Newton',
                contenido: 'Clase creada por la seed para probar el resumen de la transcripción.',
                fecha_hora_inicio: inicio,
                fecha_hora_fin: new Date(inicio.getTime() + 60 * 60 * 1000),
                cupo_maximo: idsAlumnos.length,
                precio: 0,
                tipo: 'grupal',
                origen: 'profesor',
                estado: 'finalizada',
                profesorAsistio: true,
                profesorIngreso: inicio
            }
        })
    }

    for (const idAlumno of idsAlumnos) {
        const inscripcion = await prisma.inscripcion.findFirst({ where: { id_clase: clase.id_clase, id_alumno: idAlumno } })
        if (!inscripcion) {
            await prisma.inscripcion.create({
                data: { id_clase: clase.id_clase, id_alumno: idAlumno, estado: 'confirmada', asistio: true }
            })
        } else if (inscripcion.estado !== 'confirmada' || !inscripcion.asistio) {
            await prisma.inscripcion.update({
                where: { id_inscripcion: inscripcion.id_inscripcion },
                data: { estado: 'confirmada', asistio: true, expiraEn: null }
            })
        }
    }
    const inscriptos = await prisma.inscripcion.count({
        where: { id_clase: clase.id_clase, estado: 'confirmada' }
    })
    if (clase.cupo_maximo < inscriptos || (inscriptos > 1 && clase.tipo !== 'grupal')) {
        clase = await prisma.clase.update({
            where: { id_clase: clase.id_clase },
            data: { cupo_maximo: Math.max(clase.cupo_maximo, inscriptos), tipo: 'grupal' }
        })
    }

    const transcripcion = { contenido: TRANSCRIPCION_DEMO, resumen: null, fecha_generacion: clase.fecha_hora_fin }
    await prisma.transcripcion.upsert({
        where: { id_clase: clase.id_clase },
        update: {},
        create: { id_clase: clase.id_clase, idioma: 'es', visible_alumnos: true, ...transcripcion }
    })

    const tituloQuiz = 'Leyes de Newton (demo)'
    const quiz = await prisma.quiz.findFirst({ where: { id_clase: clase.id_clase, titulo: tituloQuiz } })
    if (!quiz) {
        await prisma.quiz.create({
            data: {
                id_clase: clase.id_clase,
                id_profesor: idProfesor,
                titulo: tituloQuiz,
                estado: true,
                preguntas: {
                    create: [
                        {
                            orden: 1,
                            enunciado: '¿Qué sucede cuando la fuerza neta sobre un cuerpo es cero?',
                            opciones: { create: [
                                { texto: 'Mantiene su estado de reposo o movimiento rectilíneo uniforme', es_correcto: true },
                                { texto: 'Siempre acelera', es_correcto: false },
                                { texto: 'Siempre se detiene', es_correcto: false }
                            ] }
                        },
                        {
                            orden: 2,
                            enunciado: '¿Cuál es la aceleración de un carrito de 5 kg con una fuerza neta de 20 N?',
                            opciones: { create: [
                                { texto: '4 m/s²', es_correcto: true },
                                { texto: '5 m/s²', es_correcto: false },
                                { texto: '100 m/s²', es_correcto: false }
                            ] }
                        },
                        {
                            orden: 3,
                            enunciado: '¿Por qué las fuerzas de acción y reacción no se anulan?',
                            opciones: { create: [
                                { texto: 'Porque actúan sobre cuerpos distintos', es_correcto: true },
                                { texto: 'Porque tienen distinta magnitud', es_correcto: false },
                                { texto: 'Porque actúan en la misma dirección', es_correcto: false }
                            ] }
                        }
                    ]
                }
            }
        })
    }
    console.log(`  Transcripción y quiz: id_clase ${clase.id_clase}`)
}

async function main() {
    const area = await prisma.areaConocimiento.upsert({
        where: { nombreArea: 'Ciencias exactas' },
        update: {},
        create: { nombreArea: 'Ciencias exactas' }
    })
 
    const idsMaterias: string[] = []
    for (const nombreMateria of ['Matematica', 'Fisica', 'Quimica']) {
        const materia = await prisma.materia.upsert({
            where: { nombreMateria },
            update: {},
            create: { nombreMateria, id_area_conocimiento: area.id_area }
        })
        idsMaterias.push(materia.id_materia)
    }
 
    const contrasena = await hashPassword(CONTRASENA)
 
    const profesor = await crearProfesor({
        email: 'profesor@mentorar.test',
        nombre: 'Profesor Demo',
        tarifa: 8000,
        descripcion: 'Profesor de matematica, fisica y quimica. Clases individuales para nivel secundario y universitario.',
        biografia: 'Ingeniero con 8 anos de experiencia dando clases particulares.',
        desfaseLat: 0.004,
        desfaseLng: 0.004,
        ciudad: 'Neuquén',
        provincia: 'Neuquén',
        idsMaterias,
        contrasena
    })
 
    const profesorGratis = await crearProfesor({
        email: 'profesorgratis@mentorar.test',
        nombre: 'Profesor Gratis',
        tarifa: 0,
        descripcion: 'Clases de prueba sin costo (la reserva se confirma sin pasar por Mercado Pago).',
        biografia: 'Cuenta de prueba para reservar sin pagar.',
        desfaseLat: -0.006,
        desfaseLng: 0.003,
        ciudad: 'Neuquén',
        provincia: 'Neuquén',
        idsMaterias,
        contrasena
    })

    const profesorSinMaterias = await crearProfesor({
        email: 'profesorsinmaterias@mentorar.test',
        nombre: 'Profesor Sin Materias',
        tarifa: 7000,
        descripcion: 'Cuenta de prueba para comprobar el perfil antes de agregar materias.',
        biografia: 'Agregá materias desde la opción Mis materias.',
        desfaseLat: 0.002,
        desfaseLng: -0.005,
        ciudad: 'Neuquén',
        provincia: 'Neuquén',
        idsMaterias: [],
        contrasena
    })

    const profesoresPresentacion = [
        {
            email: 'lucia.profesor@mentorar.test',
            nombre: 'Lucía Fernández',
            tarifa: 7500,
            descripcion: 'Matemática y física para secundaria y primeros años de universidad.',
            biografia: 'Profesora de ciencias exactas. Me gusta explicar con ejemplos cotidianos y ejercicios paso a paso.',
            desfaseLat: 0.0169,
            desfaseLng: 0.0644,
            ciudad: 'Cipolletti',
            provincia: 'Río Negro',
            idsMaterias: [idsMaterias[0], idsMaterias[1]]
        },
        {
            email: 'martin.profesor@mentorar.test',
            nombre: 'Martín González',
            tarifa: 9000,
            descripcion: 'Apoyo en matemática, física y química, preparación de exámenes y resolución de problemas.',
            biografia: 'Ingeniero químico con experiencia en acompañamiento de estudiantes universitarios.',
            desfaseLat: 0.0186,
            desfaseLng: 0.0741,
            ciudad: 'Cipolletti',
            provincia: 'Río Negro',
            idsMaterias: [idsMaterias[0], idsMaterias[1], idsMaterias[2]]
        },
        {
            email: 'valentina.profesor@mentorar.test',
            nombre: 'Valentina Ruiz',
            tarifa: 8500,
            descripcion: 'Clases de matemática y física con explicaciones claras y material de práctica.',
            biografia: 'Profesora de ciencias dedicada al aprendizaje personalizado para cada estudiante.',
            desfaseLat: -0.0004,
            desfaseLng: -0.1709,
            ciudad: 'Plottier',
            provincia: 'Neuquén',
            idsMaterias: [idsMaterias[0], idsMaterias[1]]
        },
        {
            email: 'diego.profesor@mentorar.test',
            nombre: 'Diego Pérez',
            tarifa: 7000,
            descripcion: 'Matemática, física y química: preparación de parciales y acompañamiento semanal.',
            biografia: 'Docente de ciencias con interés en conectar la teoría con ejercicios prácticos.',
            desfaseLat: 0.0076,
            desfaseLng: -0.1789,
            ciudad: 'Plottier',
            provincia: 'Neuquén',
            idsMaterias
        }
    ]
    const profesores = []
    for (const datos of profesoresPresentacion) {
        profesores.push(await crearProfesor({ ...datos, contrasena }))
    }
 
    const alumno = await crearAlumno('alumno@mentorar.test', 'Alumno Demo', contrasena)
    const alumnosPresentacion = [
        { email: 'sofia.alumno@mentorar.test', nombre: 'Sofía Martínez', biografia: 'Estudiante universitaria que busca reforzar matemática.' },
        { email: 'tomas.alumno@mentorar.test', nombre: 'Tomás García', biografia: 'Estudiante interesado en física y resolución de problemas.' },
        { email: 'camila.alumno@mentorar.test', nombre: 'Camila López', biografia: 'Estudiante preparando sus exámenes de ciencias exactas.' },
        { email: 'mateo.alumno@mentorar.test', nombre: 'Mateo Díaz', biografia: 'Estudiante que disfruta aprender con ejemplos prácticos.' }
    ]
    const alumnos = []
    for (const datos of alumnosPresentacion) {
        alumnos.push(await crearAlumno(datos.email, datos.nombre, contrasena, datos.biografia))
    }
    const idsAlumnos = [alumno.id_alumno, ...alumnos.map((a) => a.id_alumno)]
    await crearAdmin(contrasena)
 
    await crearClaseDadaConResena(profesor.id_profesor, alumno.id_alumno, idsMaterias[0], 8000)
    await crearClasesPruebaReclamos(profesor.id_profesor, alumno.id_alumno, idsMaterias[0])
    await crearClaseFutura(profesor.id_profesor, idsMaterias[0], 'Matematica', 8000)
    await crearClaseFutura(profesorGratis.id_profesor, idsMaterias[1], 'Fisica', 0)
    await crearClaseConAlumno(profesor.id_profesor, alumno.id_alumno, idsMaterias[0])
    await crearClasesParaVideollamada(profesor.id_profesor, idsAlumnos, idsMaterias[0])
    for (const profesorDemo of [profesor, profesorGratis, profesorSinMaterias, ...profesores]) {
        await crearClaseConTranscripcion(profesorDemo.id_profesor, idsMaterias[1], idsAlumnos)
    }
    for (const [indice, profesorPresentacion] of profesores.entries()) {
        await crearClaseFutura(profesorPresentacion.id_profesor, idsMaterias[0], 'Matematica', profesoresPresentacion[indice].tarifa)
        await crearClaseDadaConResena(profesorPresentacion.id_profesor, alumnos[indice].id_alumno, idsMaterias[0], profesoresPresentacion[indice].tarifa)
    }

    console.log('Datos de prueba cargados')
    console.log(`  Contrasena de todas las cuentas: ${CONTRASENA}`)
    console.log('  Alumno:             alumno@mentorar.test')
    console.log('  Profesor (8000):    profesor@mentorar.test')
    console.log('  Profesor (gratis):  profesorgratis@mentorar.test')
    console.log('  Profesor sin materias: profesorsinmaterias@mentorar.test')
    console.log(`  Profesores adicionales: ${profesoresPresentacion.map((p) => p.email).join(', ')}`)
    console.log(`  Alumnos adicionales: ${alumnosPresentacion.map((a) => a.email).join(', ')}`)
    console.log('  Admin:               admin@mentorar.test')
    console.log(`  Ubicacion base: ${LAT}, ${LNG}`)
    console.log(`  id_profesor demo: ${profesor.id_profesor}`)
    console.log('  Reclamos: alumno@mentorar.test tiene dos clases históricas de prueba; solo una permite reclamar.')
    console.log('  Horarios de reserva: franjas diarias por materia, a partir de las 09:00.')
    console.log('  Videollamada de presentación: 9 de diciembre de 2026 de 20:00 a 21:00 (Argentina).')
    console.log('  Videollamada de prueba: disponible al ejecutar la seed, salvo cerca de la presentación, cuando se programa para después.')
}
 
main()
    .catch((error) => {
        console.error('Error al cargar los datos de prueba', { message: (error as Error).message })
        process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())