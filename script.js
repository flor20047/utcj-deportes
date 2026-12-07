import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  where,
  getDocs
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyD7hJxDRhvQ-kEUuW-u-1VB4PxFYfm5gHk",
  authDomain: "reserva-de-canchas-7c4fe.firebaseapp.com",
  projectId: "reserva-de-canchas-7c4fe",
  storageBucket: "reserva-de-canchas-7c4fe.firebasestorage.app",
  messagingSenderId: "641171799450",
  appId: "1:641171799450:web:dd6aabaf33844ffabc4e23",
  measurementId: "G-77SXH9RJ0F"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// ==========================================
// CONFIGURACIÓN DE AVISO A GUARDIAS (WHATSAPP)
// ==========================================
const TELEFONO_GUARDIAS = "5216565820629";

function obtenerIndicacionCancha(canchaTexto) {
  const cancha = (canchaTexto || "").toLowerCase().trim();

  if (cancha.includes("gimnasio")) {
    return "Favor de habilitar el acceso al Gimnasio.";
  }
  if (
    cancha.includes("basketball") ||
    cancha.includes("básquetbol") ||
    cancha.includes("basquetbol") ||
    cancha.includes("basquet") ||
    cancha.includes("básquet")
  ) {
    return "Favor de abrir la Cancha de basketball.";
  }
  if (
    cancha.includes("pasto") ||
    cancha.includes("sintético") ||
    cancha.includes("sintetico")
  ) {
    return "Favor de abrir la Cancha de pasto sintético.";
  }

  return `Favor de abrir el espacio deportivo solicitado (${canchaTexto || "no especificado"}).`;
}

function abrirVentanaWhatsApp(mensaje) {
  const urlWhatsApp = `https://wa.me/${TELEFONO_GUARDIAS}?text=${encodeURIComponent(mensaje)}`;

  const ancho = 520;
  const alto = 680;
  const izquierda = Math.max(0, (window.screen.width - ancho) / 2);
  const arriba = Math.max(0, (window.screen.height - alto) / 2);

  const popup = window.open(
    urlWhatsApp,
    "WhatsAppGuardias",
    `width=${ancho},height=${alto},left=${izquierda},top=${arriba},noopener,noreferrer`
  );

  if (!popup) {
    window.open(urlWhatsApp, "_blank", "noopener,noreferrer");
  }
}

function notificarGuardiasWhatsApp(reserva) {
  if (!reserva) return;

  const folio = reserva.folio || "Sin folio";
  const cancha = reserva.cancha || "Cancha UTCJ";
  const fecha = reserva.fecha || "Por confirmar";
  const hora = reserva.hora || "Por confirmar";
  const responsable = reserva.nombreUsuario || "Usuario UTCJ";
  const indicacion = obtenerIndicacionCancha(cancha);

  const mensaje =
    `*Aviso de Apertura - UTCJ Deportes*\n` +
    `• *Folio:* ${folio}\n` +
    `• *Espacio:* ${cancha}\n` +
    `• *Fecha:* ${fecha}\n` +
    `• *Horario:* ${hora}\n` +
    `• *Responsable:* ${responsable}\n` +
    `• *Indicación:* ${indicacion}`;

  abrirVentanaWhatsApp(mensaje);
}

window.enviarResumenGuardiasWhatsApp = function () {
  const canchaSel = filtroCancha ? filtroCancha.value : "TODAS";
  const texto = inputBuscar ? inputBuscar.value.trim().toLowerCase() : "";

  const aprobadas = todasLasReservas.filter((r) => {
    const est = (r.estado || "").trim().toLowerCase();
    if (est !== "aprobada" && est !== "confirmada") return false;

    const coincideCancha = canchaSel === "TODAS" || (r.cancha || "") === canchaSel;
    const bloqueTexto = `${r.folio || ""} ${r.nombreUsuario || ""} ${r.fecha || ""}`.toLowerCase();
    const coincideBusqueda = !texto || bloqueTexto.includes(texto);

    return coincideCancha && coincideBusqueda;
  });

  if (aprobadas.length === 0) {
    alert("No hay reservaciones aprobadas visibles con los filtros actuales para enviar.");
    return;
  }

  const listado = aprobadas
    .map((r, i) => {
      const cancha = r.cancha || "Espacio UTCJ";
      const indicacion = obtenerIndicacionCancha(cancha);
      return (
        `*${i + 1}. ${cancha}* (${r.folio || "Sin folio"})\n` +
        `   • Fecha: ${r.fecha || "Por confirmar"} | Horario: ${r.hora || "Por confirmar"}\n` +
        `   • Responsable: ${r.nombreUsuario || "Usuario UTCJ"}\n` +
        `   • ${indicacion}`
      );
    })
    .join("\n\n");

  const mensaje =
    `*Resumen de Aperturas Aprobadas - UTCJ Deportes*\n` +
    `Total de espacios aprobados: *${aprobadas.length}*\n\n` +
    `${listado}`;

  abrirVentanaWhatsApp(mensaje);
};

// Horas extra después de terminar la reserva antes de borrar la foto Base64 de Firestore
const HORAS_EXTRA_LIMPIEZA = 24;
const LIMPIEZA_EXTRA_MILLIS = HORAS_EXTRA_LIMPIEZA * 60 * 60 * 1000;
const idsEnLimpieza = new Set();
