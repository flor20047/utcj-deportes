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
    `• *Cancha:* ${cancha}\n` +
    `• *Fecha:* ${fecha}\n` +
    `• *Horario:* ${hora}\n` +
    `• *Responsable:* ${responsable}\n` +
    `• *Indicación:* ${indicacion}`;

  const urlWhatsApp = `https://wa.me/${TELEFONO_GUARDIAS}?text=${encodeURIComponent(mensaje)}`;
  const ventana = window.open(urlWhatsApp, "_blank", "noopener,noreferrer");
  if (!ventana) {
    window.location.href = urlWhatsApp;
  }
}

// Horas extra después de terminar la reserva antes de borrar la foto Base64 de Firestore
const HORAS_EXTRA_LIMPIEZA = 24;
const LIMPIEZA_EXTRA_MILLIS = HORAS_EXTRA_LIMPIEZA * 60 * 60 * 1000;
const idsEnLimpieza = new Set();
const idsMarcadosEnRevision = new Set();

const tablaReservasBody = document.getElementById("tablaReservasBody");
const inputBuscar = document.getElementById("inputBuscar");
const filtroCancha = document.getElementById("filtroCancha");
const filtroEstado = document.getElementById("filtroEstado");
const contadorResultados = document.getElementById("contadorResultados");

const modalReserva = document.getElementById("modalReserva");
const formNuevaReserva = document.getElementById("formNuevaReserva");
const modalError = document.getElementById("modalError");

let todasLasReservas = [];
let unsubscribeReservas = null;

const MESES_ES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

function formatearFechaComoAndroid(isoDate) {
  const [year, month, day] = isoDate.split("-");
  const diaNum = parseInt(day, 10);
  const mesTexto = MESES_ES[parseInt(month, 10) - 1];
  return `${diaNum} de ${mesTexto} del ${year}`;
}

window.validarEnFirestore = async function (correo, pass) {
  try {
    const q = query(collection(db, "usuarios"), where("correo", "==", correo));
    const snap = await getDocs(q);

    if (snap.empty) {
      return { ok: false, mensaje: "Correo no registrado como administrador." };
    }

    let autorizado = false;
    let nombreAdmin = "Administrador";

    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const passGuardada = data.password || data.contrasena || "";
      const rol = (data.rol || "").toLowerCase();

      if (passGuardada === pass && (rol === "admin" || rol === "tutor")) {
        autorizado = true;
        nombreAdmin = data.nombre || "Administrador UTCJ";
      }
    });

    if (autorizado) {
      return { ok: true, nombre: nombreAdmin };
    }
    return { ok: false, mensaje: "Contraseña incorrecta o sin permisos de administrador." };
  } catch (err) {
    return { ok: false, mensaje: "Error de Firebase: " + err.message };
  }
};

// Cambia automáticamente a "En revisión" en cuanto la solicitud aparece vista en el panel web
async function marcarVistasEnRevision() {
  for (const r of todasLasReservas) {
    const est = (r.estado || "").trim().toLowerCase();
    if (est === "solicitud enviada" && !idsMarcadosEnRevision.has(r.id)) {
      idsMarcadosEnRevision.add(r.id);
      try {
        await updateDoc(doc(db, "reservas", r.id), {
          estado: "En revisión"
        });
      } catch (err) {
        console.warn("No se pudo pasar a En revisión:", r.id, err.message);
      } finally {
        idsMarcadosEnRevision.delete(r.id);
      }
    }
  }
}

function debeLimpiarCredencial(r) {
  if (!r.credencialBase64 || !r.finReservaMillis) return false;
  const limiteBorrado = Number(r.finReservaMillis) + LIMPIEZA_EXTRA_MILLIS;
  return Date.now() > limiteBorrado;
}

async function limpiarCredencialesVencidas() {
  for (const r of todasLasReservas) {
    if (debeLimpiarCredencial(r) && !idsEnLimpieza.has(r.id)) {
      idsEnLimpieza.add(r.id);
      try {
        await updateDoc(doc(db, "reservas", r.id), {
          credencialBase64: "",
          credencialAdjunta: false,
          credencialLimpiadaPorTiempo: true
        });
      } catch (err) {
        console.warn("No se pudo limpiar credencial vencida en", r.id, err.message);
      } finally {
        idsEnLimpieza.delete(r.id);
      }
    }
  }
}

window.iniciarFirebasePanel = function () {
  if (unsubscribeReservas) unsubscribeReservas();

  unsubscribeReservas = onSnapshot(
    collection(db, "reservas"),
    (snapshot) => {
      todasLasReservas = [];
      snapshot.forEach((docSnap) => {
        todasLasReservas.push({
          id: docSnap.id,
          ...docSnap.data()
        });
      });

      marcarVistasEnRevision();
      limpiarCredencialesVencidas();
      actualizarMetricas();
      renderizarTabla();
      if (!modalReserva.classList.contains("oculto")) {
        renderizarSelectorHorarios();
      }
    },
    (error) => {
      tablaReservasBody.innerHTML = `
        <tr>
          <td colspan="8" class="empty-cell" style="color:#b3261e;">
            Error al leer Cloud Firestore: ${error.message}
          </td>
        </tr>
      `;
    }
  );
};

const sesionActiva = sessionStorage.getItem("utcjAdmin");
if (sesionActiva) {
  document.getElementById("adminNombre").textContent = sesionActiva;
  document.getElementById("vistaLogin").classList.add("oculto");
  document.getElementById("vistaDashboard").classList.remove("oculto");
  window.iniciarFirebasePanel();
}

function actualizarMetricas() {
  const total = todasLasReservas.length;
  let pendientes = 0;
  let aprobadas = 0;
  let rechazadas = 0;

  todasLasReservas.forEach((r) => {
    const est = (r.estado || "").toLowerCase();
    if (est === "aprobada" || est === "confirmada") {
      aprobadas++;
    } else if (est === "rechazada") {
      rechazadas++;
    } else {
      pendientes++;
    }
  });

  document.getElementById("statTotal").textContent = total;
  document.getElementById("statPendientes").textContent = pendientes;
  document.getElementById("statAprobadas").textContent = aprobadas;
  document.getElementById("statRechazadas").textContent = rechazadas;
}

function claseBadgeEstado(estado) {
  const est = (estado || "").toLowerCase();
  if (est === "aprobada" || est === "confirmada") return "status-aprobada";
  if (est === "en revisión" || est === "revision") return "status-revision";
  if (est === "rechazada") return "status-rechazada";
  return "status-enviada";
}

function renderCeldaCredencial(r) {
  if (r.credencialBase64) {
    return `
      <img
        src="data:image/jpeg;base64,${r.credencialBase64}"
        alt="Credencial"
        title="Clic para ampliar"
        onclick="verCredencialModal('${r.id}')"
        style="width:54px;height:38px;object-fit:cover;border-radius:8px;cursor:pointer;border:1.5px solid #dce5e2;"
      />
    `;
  }

  if (r.credencialLimpiadaPorTiempo) {
    return `<span style="font-size:12px;color:#5c6f68;">Depurada por tiempo</span>`;
  }

  return `<span style="font-size:12px;color:#5c6f68;">Sin foto</span>`;
}

window.verCredencialModal = function (idDoc) {
  const r = todasLasReservas.find((item) => item.id === idDoc);
  if (!r || !r.credencialBase64) return;

  document.getElementById("tituloModalCredencial").textContent = `Credencial • ${r.folio || "Reserva"}`;
  document.getElementById("imgModalCredencial").src = `data:image/jpeg;base64,${r.credencialBase64}`;
  document.getElementById("infoModalCredencial").textContent = `${r.nombreUsuario || "Usuario UTCJ"} — ${r.fecha || ""} (${r.hora || ""})`;
  document.getElementById("modalCredencial").classList.remove("oculto");
};

window.cerrarModalCredencial = function () {
  document.getElementById("modalCredencial").classList.add("oculto");
  document.getElementById("imgModalCredencial").removeAttribute("src");
};

function renderizarTabla() {
  const texto = inputBuscar.value.trim().toLowerCase();
  const canchaSel = filtroCancha.value;
  const estadoSel = filtroEstado.value;

  const filtradas = todasLasReservas.filter((r) => {
    const coincideCancha = canchaSel === "TODAS" || (r.cancha || "") === canchaSel;
    const coincideEstado = estadoSel === "TODOS" || (r.estado || "") === estadoSel;

    const bloqueTexto = `${r.folio || ""} ${r.nombreUsuario || ""} ${r.correoUsuario || ""} ${r.motivo || ""}`.toLowerCase();
    const coincideBusqueda = !texto || bloqueTexto.includes(texto);

    return coincideCancha && coincideEstado && coincideBusqueda;
  });

  contadorResultados.textContent = `${filtradas.length} ${filtradas.length === 1 ? "registro" : "registros"}`;

  if (filtradas.length === 0) {
    tablaReservasBody.innerHTML = `
      <tr>
        <td colspan="8" class="empty-cell">No hay reservaciones que coincidan con los filtros.</td>
      </tr>
    `;
    return;
  }

  tablaReservasBody.innerHTML = filtradas
    .map(
      (r) => `
      <tr>
        <td><strong>${r.folio || "Sin folio"}</strong></td>
        <td>${r.cancha || "Cancha UTCJ"}</td>
        <td>
          <div>${r.fecha || ""}</div>
          <small style="color:#1b4d3e;font-weight:700;">${r.hora || ""}</small>
        </td>
        <td>
          <div><strong>${r.nombreUsuario || "Usuario UTCJ"}</strong></div>
          <small style="color:#5c6f68;">${r.correoUsuario || "Ventanilla presencial"}</small>
        </td>
        <td>${r.motivo || "Práctica deportiva"}</td>
        <td>${renderCeldaCredencial(r)}</td>
        <td>
          <span class="status-badge ${claseBadgeEstado(r.estado)}">
            ${r.estado || "En revisión"}
          </span>
        </td>
        <td>
          <div class="actions-cell">
            <button class="btn-xs btn-ok" onclick="cambiarEstado('${r.id}', 'Aprobada')">Aprobar</button>
            <button class="btn-xs btn-no" onclick="cambiarEstado('${r.id}', 'Rechazada')">Rechazar</button>
            <button class="btn-xs btn-del" onclick="eliminarReserva('${r.id}', '${r.folio || ""}')">Eliminar</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");
}

window.cambiarEstado = async (idDoc, nuevoEstado) => {
  try {
    await updateDoc(doc(db, "reservas", idDoc), {
      estado: nuevoEstado
    });

    if (nuevoEstado === "Aprobada") {
      const reservaAprobada = todasLasReservas.find((item) => item.id === idDoc);
      notificarGuardiasWhatsApp(reservaAprobada);
    }
  } catch (err) {
    alert("Error al actualizar estado: " + err.message);
  }
};

window.eliminarReserva = async (idDoc, folio) => {
  const confirmar = confirm(`¿Seguro que deseas eliminar la reservación ${folio}?`);
  if (!confirmar) return;

  try {
    await deleteDoc(doc(db, "reservas", idDoc));
  } catch (err) {
    alert("Error al eliminar: " + err.message);
  }
};

inputBuscar.addEventListener("input", renderizarTabla);
filtroCancha.addEventListener("change", renderizarTabla);
filtroEstado.addEventListener("change", renderizarTabla);

// --- SELECTOR DE MÚLTIPLES HORARIOS (DOCUMENTO ÚNICO) ---
const HORARIOS_DISPONIBLES = [
  "09:00 hrs", "10:00 hrs", "11:00 hrs", "12:00 hrs",
  "13:00 hrs", "14:00 hrs", "15:00 hrs", "16:00 hrs",
  "17:00 hrs", "18:00 hrs", "19:00 hrs", "20:00 hrs"
];

let horasSeleccionadas = new Set();
const gridHorarios = document.getElementById("gridHorarios");
const resCancha = document.getElementById("resCancha");
const resFecha = document.getElementById("resFecha");

function renderizarSelectorHorarios() {
  if (!gridHorarios) return;

  const cancha = resCancha.value;
  const fechaISO = resFecha.value;
  const fechaFormateada = fechaISO ? formatearFechaComoAndroid(fechaISO) : "";

  gridHorarios.innerHTML = "";

  HORARIOS_DISPONIBLES.forEach((hora) => {
    const ocupada = todasLasReservas.some((r) => {
      const est = (r.estado || "").toLowerCase();
      if (est === "rechazada" || est === "cancelada") return false;
      if (r.cancha !== cancha || r.fecha !== fechaFormateada) return false;

      if (Array.isArray(r.horarios)) {
        return r.horarios.includes(hora);
      }
      return (r.hora || "").includes(hora);
    });

    if (ocupada) {
      horasSeleccionadas.delete(hora);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = hora;
    btn.className = "hour-chip";

    if (ocupada) {
      btn.classList.add("occupied");
      btn.disabled = true;
      btn.title = "Horario ya ocupado";
    } else {
      if (horasSeleccionadas.has(hora)) {
        btn.classList.add("selected");
      }
      btn.addEventListener("click", () => {
        if (horasSeleccionadas.has(hora)) {
          horasSeleccionadas.delete(hora);
          btn.classList.remove("selected");
        } else {
          horasSeleccionadas.add(hora);
          btn.classList.add("selected");
        }
      });
    }

    gridHorarios.appendChild(btn);
  });
}

resCancha.addEventListener("change", renderizarSelectorHorarios);
resFecha.addEventListener("change", renderizarSelectorHorarios);

document.getElementById("btnAbrirModal").addEventListener("click", () => {
  modalError.classList.add("oculto");
  formNuevaReserva.reset();
  horasSeleccionadas.clear();

  const hoyISO = new Date().toISOString().split("T")[0];
  resFecha.min = hoyISO;
  resFecha.value = hoyISO;

  renderizarSelectorHorarios();
  modalReserva.classList.remove("oculto");
});

function cerrarModal() {
  modalReserva.classList.add("oculto");
}

document.getElementById("btnCerrarModal").addEventListener("click", cerrarModal);
document.getElementById("btnCancelarModal").addEventListener("click", cerrarModal);

formNuevaReserva.addEventListener("submit", async (e) => {
  e.preventDefault();
  modalError.classList.add("oculto");

  if (horasSeleccionadas.size === 0) {
    modalError.textContent = "Selecciona al menos un horario disponible.";
    modalError.classList.remove("oculto");
    return;
  }

  const cancha = resCancha.value;
  const fechaISO = resFecha.value;
  const fechaFormateada = formatearFechaComoAndroid(fechaISO);
  const estado = document.getElementById("resEstado").value;
  const nombreUsuario = document.getElementById("resNombre").value.trim();
  const motivo = document.getElementById("resMotivo").value.trim();

  const horasOrdenadas = HORARIOS_DISPONIBLES.filter((h) => horasSeleccionadas.has(h));
  const numeroFolio = Math.floor(1000 + Math.random() * 9000);
  const folioBase = `UTCJ-2026-${numeroFolio}`;

  const btnGuardar = document.getElementById("btnGuardarReserva");
  btnGuardar.disabled = true;
  btnGuardar.textContent = "Guardando...";

  try {
    await addDoc(collection(db, "reservas"), {
      folio: folioBase,
      cancha,
      fecha: fechaFormateada,
      hora: horasOrdenadas.join(", "),
      horarios: horasOrdenadas,
      motivo,
      nombreUsuario,
      correoUsuario: "",
      estado,
      credencialAdjunta: false,
      credencialBase64: "",
      origen: "Ventanilla Web"
    });

    cerrarModal();
  } catch (err) {
    modalError.textContent = "Error al guardar en Firestore: " + err.message;
    modalError.classList.remove("oculto");
  } finally {
    btnGuardar.disabled = false;
    btnGuardar.textContent = "Guardar Reservación";
  }
});

setInterval(() => {
  if (!document.getElementById("vistaDashboard").classList.contains("oculto")) {
    limpiarCredencialesVencidas();
    renderizarTabla();
  }
}, 60000);
