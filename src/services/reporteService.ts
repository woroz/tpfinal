import { prisma } from "../utils/prisma.js";
import { AppError } from "../utils/error.js";
import { ESTADO_INSCRIPCION } from "../utils/estados.js";

export const reporteService = {
    crearReporte: async (
        idUsuarioReportante: string, 
        idUsuarioReportado: string, 
        motivo: string
    ) => {
        const inscripcion = await prisma.inscripcion.findFirst({
            where: {
                estado: ESTADO_INSCRIPCION.confirmada,
                alumno: { id_usuario: idUsuarioReportante },
                clase: { profesor: { id_usuario: idUsuarioReportado } },
            },
            select: { id_inscripcion: true },
        });
        if (!inscripcion) {
            throw new AppError("Solo podés reportar a un profesor con quien tengas una reserva confirmada.", 403);
        }
        return await prisma.reporte.create({
            data: {
                id_usuario_reportante: idUsuarioReportante,
                id_usuario_reportado: idUsuarioReportado,
                motivo,
                estado: "PENDIENTE",
            },
        });
    }
};