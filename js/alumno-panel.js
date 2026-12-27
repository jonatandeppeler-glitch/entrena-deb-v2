import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const VENTANA_EDICION_MS = 5 * 60 * 1000; // 5 minutos

function calcular1RM(peso, reps) {
  const p = Number(peso);
  const r = Number(reps);
  if (!p || p <= 0 || !r || r <= 0 || r > 10) return null;
  if (r === 1) return Math.round(p * 10) / 10;
  return Math.round(p * (1 + r / 30) * 10) / 10;
}

function esHoy(fechaIso) {
  if (!fechaIso) return false;
  const d = new Date(fechaIso);
  const hoy = new Date();
  return (
    d.getFullYear() === hoy.getFullYear() &&
    d.getMonth() === hoy.getMonth() &&
    d.getDate() === hoy.getDate()
  );
}

function hoyISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function haceDias(fechaStr, dias) {
  if (!fechaStr) return false;
  const f = /^\d{4}-\d{2}-\d{2}$/.test(String(fechaStr))
    ? new Date(`${fechaStr}T12:00:00`)
    : new Date(fechaStr);
  const limite = Date.now() - dias * 24 * 60 * 60 * 1000;
  return f.getTime() >= limite;
}

function msRestantesEdicion(fechaIso) {
  if (!fechaIso) return 0;
  const diff = Date.now() - new Date(fechaIso).getTime();
  return Math.max(0, VENTANA_EDICION_MS - diff);
}

function parsearTiempoASegundos(valor) {
  const txt = String(valor ?? '').trim();
  if (!txt) return null;
  if (txt.includes(':')) {
    const partes = txt.split(':');
    if (partes.length !== 2) return NaN;
    const min = parseInt(partes[0], 10);
    const seg = parseInt(partes[1], 10);
    if (Number.isNaN(min) || Number.isNaN(seg) || min < 0 || seg < 0 || seg >= 60) return NaN;
    return min * 60 + seg;
  }
  const seg = parseInt(txt, 10);
  if (Number.isNaN(seg) || seg < 0) return NaN;
  return seg;
}

function formatearSegundos(seg) {
  if (seg == null || Number.isNaN(Number(seg))) return '';
  const total = Math.max(0, Math.round(Number(seg)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatearFechaCorta(fechaIso) {
  if (!fechaIso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(fechaIso))) {
    const [y, m, d] = String(fechaIso).split('-');
    return `${d}/${m}/${y}`;
  }
  return new Date(fechaIso).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

function formatearDiaMes(fechaIso) {
  if (!fechaIso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(fechaIso))) {
    const [, m, d] = String(fechaIso).split('-');
    return `${d}/${m}`;
  }
  return new Date(fechaIso).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit'
  });
}

function resumenMarcaHibrido(reg) {
  if (!reg) return '';
  const partes = [];
  if (reg.tiempo_segundos != null) partes.push(`⏱ ${formatearSegundos(reg.tiempo_segundos)}`);
  if (reg.distancia_metros != null) partes.push(`${reg.distancia_metros} m`);
  if (reg.repeticiones != null) partes.push(`${reg.repeticiones} reps`);
  return partes.join(' · ') || 'Completado';
}

function obtenerDiasOrdenados(lista) {
  const mapa = new Map();
  lista.forEach(item => {
    const clave = item.dia || 'Día 1';
    if (!mapa.has(clave)) {
      mapa.set(clave, { dia: clave, dia_num: item.dia_num ?? 0 });
    }
  });
  return Array.from(mapa.values()).sort((a, b) => a.dia_num - b.dia_num);
}

function calcularHoyToca(dias, ultimaSesion) {
  if (dias.length === 0) return null;
  if (!ultimaSesion) return dias[0].dia;
  const idxUltimo = dias.findIndex(d => d.dia === ultimaSesion.dia);
  const idxSiguiente = idxUltimo >= 0 ? (idxUltimo + 1) % dias.length : 0;
  return dias[idxSiguiente].dia;
}

// Gráfico de línea SVG liviano (sin dependencias externas)
function renderGraficoLineaSVG(puntos, { color = '#22c55e', formatVal = (v) => String(v) } = {}) {
  if (!puntos || puntos.length === 0) {
    return `<p style="opacity:0.7; margin:8px 0 0 0; font-size:0.9rem;">Sin datos suficientes todavía.</p>`;
  }

  const W = 600;
  const H = 190;
  const padL = 48;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = puntos.map(p => p.valor);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (minV === maxV) {
    minV = Math.max(0, minV - 5);
    maxV = maxV + 5;
  } else {
    const margen = (maxV - minV) * 0.15;
    minV = Math.max(0, minV - margen);
    maxV = maxV + margen;
  }

  const coords = puntos.map((p, i) => {
    const x = puntos.length === 1
      ? padL + innerW / 2
      : padL + (i / (puntos.length - 1)) * innerW;
    const y = padT + innerH - ((p.valor - minV) / (maxV - minV)) * innerH;
    return { x, y, label: p.label, valor: p.valor };
  });

  const polyline = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const midV = (minV + maxV) / 2;

  return `
    <div style="width:100%; overflow-x:auto; margin-top:10px;">
      <svg viewBox="0 0 ${W} ${H}" style="width:100%; max-width:640px; height:auto; display:block;">
        <!-- Líneas guía horizontales -->
        <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(255,255,255,0.08)" />
        <line x1="${padL}" y1="${padT + innerH / 2}" x2="${W - padR}" y2="${padT + innerH / 2}" stroke="rgba(255,255,255,0.08)" />
        <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="rgba(255,255,255,0.12)" />

        <!-- Etiquetas eje Y -->
        <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" fill="rgba(255,255,255,0.6)" font-size="10">${esc(formatVal(Math.round(maxV * 10) / 10))}</text>
        <text x="${padL - 6}" y="${padT + innerH / 2 + 4}" text-anchor="end" fill="rgba(255,255,255,0.6)" font-size="10">${esc(formatVal(Math.round(midV * 10) / 10))}</text>
        <text x="${padL - 6}" y="${padT + innerH + 4}" text-anchor="end" fill="rgba(255,255,255,0.6)" font-size="10">${esc(formatVal(Math.round(minV * 10) / 10))}</text>

        <!-- Línea principal -->
        ${coords.length > 1 ? `<polyline fill="none" stroke="${color}" stroke-width="2.5" points="${polyline}" />` : ''}

        <!-- Puntos y etiquetas -->
        ${coords.map((c, idx) => {
          const mostrarFecha = coords.length <= 7 || idx === 0 || idx === coords.length - 1 || idx % Math.ceil(coords.length / 6) === 0;
          return `
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="${color}" />
            <text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" fill="#fff" font-size="10">${esc(formatVal(c.valor))}</text>
            ${mostrarFecha ? `<text x="${c.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="rgba(255,255,255,0.6)" font-size="10">${esc(c.label)}</text>` : ''}
          `;
        }).join('')}
      </svg>
    </div>
  `;
}

export async function renderAlumnoPanel(container, perfilAlumno, onLogout) {
  let config = {};

  // Estado Fuerza
  let rutinasFuerza = [];
  let historialFuerza = [];
  let ultimaSesionFuerza = null;
  let diaHoyTocaFuerza = null;
  let diaActivoFuerza = null;
  let editandoFuerzaId = null;

  // Estado Híbrido
  let rutinasHibrido = [];
  let historialHibrido = [];
  let ultimaSesionHibrido = null;
  let diaHoyTocaHibrido = null;
  let diaActivoHibrido = null;
  let editandoHibridoId = null;

  // Estado Actividad Extra y Nutrición
  let historialActividad = [];
  let planNutricion = null;
  let historialComidas = [];

  // Estado Gamificación
  let sesionesHistorial = [];
  let catalogoTrofeos = [];
  let trofeosDesbloqueados = [];

  // Estado Mediciones y Salud
  let consentimientoSalud = null;
  let historialMediciones = [];

  // Estado Progreso (selectores)
  let ejercicioProgresoFuerza = '';
  let ejercicioProgresoHibrido = '';

  // Cronómetros activos por rutinaId
  const cronometros = new Map();

  let tabActiva = 'fuerza';

  function detenerCronometro(id) {
    const c = cronometros.get(id);
    if (!c) return;
    if (c.intervalId) {
      clearInterval(c.intervalId);
      c.intervalId = null;
    }
    if (c.inicioMs != null) {
      c.acumuladoMs += Date.now() - c.inicioMs;
      c.inicioMs = null;
    }
  }

  function limpiarTodosCronometros() {
    cronometros.forEach((c) => {
      if (c.intervalId) clearInterval(c.intervalId);
    });
    cronometros.clear();
  }

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">entrena.deb v2 — Portal del Alumno</h2>
        <small>Hola, <strong>${esc(perfilAlumno.nombre)}</strong> (${esc(perfilAlumno.email)})</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <div id="alumno-nav" class="row" style="margin-bottom:14px; gap:8px; flex-wrap:wrap;"></div>
    <div id="alumno-feedback"></div>
    <div id="alumno-contenido">Cargando tu plan...</div>
  `;

  document.getElementById('btn-salir').onclick = () => {
    limpiarTodosCronometros();
    onLogout();
  };

  const feedback = (texto, esError = false) => {
    const el = document.getElementById('alumno-feedback');
    el.innerHTML = texto ? `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>` : '';
  };

  function tieneConsentimientoFirmado() {
    return !!consentimientoSalud?.acepto_terminos;
  }

  function calcularEstadisticasAlumno() {
    const totalSesiones = sesionesHistorial.length;

    const diasSet = new Set();
    sesionesHistorial.forEach(s => {
      if (s.creado_en) diasSet.add(new Date(s.creado_en).toISOString().slice(0, 10));
    });
    historialFuerza.forEach(r => {
      if (r.creado_en) diasSet.add(new Date(r.creado_en).toISOString().slice(0, 10));
    });
    historialHibrido.forEach(r => {
      if (r.creado_en) diasSet.add(new Date(r.creado_en).toISOString().slice(0, 10));
    });

    const max1RM = historialFuerza.reduce((max, r) => {
      const val = Number(r.rm_estimado) || 0;
      return val > max ? val : max;
    }, 0);

    return {
      totalSesiones,
      diasDistintos: diasSet.size,
      max1RM,
      marcasHibrido: historialHibrido.length
    };
  }

  async function evaluarYDesbloquearTrofeos() {
    if (!config.switch_gamificacion || catalogoTrofeos.length === 0) return [];

    const stats = calcularEstadisticasAlumno();
    const yaDesbloqueados = new Set(trofeosDesbloqueados.map(t => t.trofeo_id));

    const cumpleCodigo = {
      primera_sesion: stats.totalSesiones >= 1,
      cinco_sesiones: stats.totalSesiones >= 5,
      diez_sesiones: stats.totalSesiones >= 10,
      tres_dias: stats.diasDistintos >= 3,
      primer_pr_ancla: stats.max1RM > 0,
      club_60: stats.max1RM >= 60,
      club_100: stats.max1RM >= 100,
      primer_hibrido: stats.marcasHibrido >= 1
    };

    const nuevos = catalogoTrofeos.filter(
      t => !yaDesbloqueados.has(t.id) && cumpleCodigo[t.codigo]
    );

    if (nuevos.length === 0) return [];

    const rows = nuevos.map(t => ({
      alumno_id: perfilAlumno.id,
      trofeo_id: t.id
    }));

    const { data, error } = await supabase
      .from('trofeos_alumnos')
      .upsert(rows, { onConflict: 'alumno_id,trofeo_id', ignoreDuplicates: true })
      .select();

    if (!error && data && data.length > 0) {
      trofeosDesbloqueados = [...trofeosDesbloqueados, ...data];
      return nuevos;
    }
    return [];
  }

  async function cargarDatos() {
    // 1. Configuración y módulos
    const { data: cfg, error: errCfg } = await supabase
      .from('alumnos_config')
      .select('*, sede:sede_id(nombre)')
      .eq('alumno_id', perfilAlumno.id)
      .maybeSingle();

    if (errCfg) {
      feedback(`Error al cargar tu configuración: ${errCfg.message}`, true);
      return;
    }
    config = cfg || {};

    // 2. Consentimiento de Salud
    const { data: cons } = await supabase
      .from('consentimientos_salud')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .maybeSingle();
    consentimientoSalud = cons || null;

    // 3. Rutinas activas (Fuerza + Híbrido)
    const { data: rutinas, error: errRut } = await supabase
      .from('rutinas_asignadas')
      .select('*, catalogo:ejercicio_id(video_url, url_media, es_ancla, grupo_muscular)')
      .eq('alumno_id', perfilAlumno.id)
      .in('modulo', ['fuerza', 'hibrido'])
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true });

    if (errRut) {
      feedback(`Error al cargar rutinas: ${errRut.message}`, true);
      rutinasFuerza = [];
      rutinasHibrido = [];
    } else {
      const todas = rutinas || [];
      rutinasFuerza = todas.filter(r => r.modulo === 'fuerza');
      rutinasHibrido = todas.filter(r => r.modulo === 'hibrido');
    }

    // 4. Historial de Fuerza
    const { data: regsF, error: errRegsF } = await supabase
      .from('registro_fuerza')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    historialFuerza = errRegsF ? [] : (regsF || []);

    // 5. Historial de Híbrido
    const { data: regsH, error: errRegsH } = await supabase
      .from('registro_hibrido')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    historialHibrido = errRegsH ? [] : (regsH || []);

    // 6. Historial de sesiones
    const { data: sesiones } = await supabase
      .from('registro_sesiones')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    sesionesHistorial = sesiones || [];
    ultimaSesionFuerza = sesionesHistorial.find(s => s.modulo === 'fuerza') || null;
    ultimaSesionHibrido = sesionesHistorial.find(s => s.modulo === 'hibrido') || null;

    // 7. Actividad Extra
    if (config.switch_actividad_extra) {
      const { data: acts } = await supabase
        .from('checkin_actividad')
        .select('*')
        .eq('alumno_id', perfilAlumno.id)
        .order('fecha', { ascending: false })
        .order('creado_en', { ascending: false })
        .limit(60);
      historialActividad = acts || [];
    }

    // 8. Nutrición
    if (config.switch_nutricion) {
      const [{ data: plan }, { data: comidas }] = await Promise.all([
        supabase
          .from('planes_nutricion')
          .select('*')
          .eq('alumno_id', perfilAlumno.id)
          .eq('activo', true)
          .order('fecha_asignacion', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('checkin_comidas')
          .select('*')
          .eq('alumno_id', perfilAlumno.id)
          .order('fecha', { ascending: false })
          .order('creado_en', { ascending: false })
          .limit(60)
      ]);
      planNutricion = plan || null;
      historialComidas = comidas || [];
    }

    // 9. Gamificación
    if (config.switch_gamificacion) {
      const [{ data: catT }, { data: misT }] = await Promise.all([
        supabase.from('catalogo_trofeos').select('*').order('creado_en', { ascending: true }),
        supabase.from('trofeos_alumnos').select('*').eq('alumno_id', perfilAlumno.id)
      ]);
      catalogoTrofeos = catT || [];
      trofeosDesbloqueados = misT || [];
      await evaluarYDesbloquearTrofeos();
    }

    // 10. Historial de Mediciones
    if (config.switch_mediciones) {
      const { data: meds } = await supabase
        .from('mediciones')
        .select('*')
        .eq('alumno_id', perfilAlumno.id)
        .order('fecha', { ascending: false })
        .order('creado_en', { ascending: false })
        .limit(50);
      historialMediciones = meds || [];
    }

    // Días Fuerza
    const diasF = obtenerDiasOrdenados(rutinasFuerza);
    diaHoyTocaFuerza = calcularHoyToca(diasF, ultimaSesionFuerza);
    if (!diaActivoFuerza || !diasF.some(d => d.dia === diaActivoFuerza)) {
      diaActivoFuerza = diaHoyTocaFuerza;
    }

    // Días Híbrido
    const diasH = obtenerDiasOrdenados(rutinasHibrido);
    diaHoyTocaHibrido = calcularHoyToca(diasH, ultimaSesionHibrido);
    if (!diaActivoHibrido || !diasH.some(d => d.dia === diaActivoHibrido)) {
      diaActivoHibrido = diaHoyTocaHibrido;
    }
  }

  function renderNav() {
    const navEl = document.getElementById('alumno-nav');

    if (!tieneConsentimientoFirmado()) {
      navEl.innerHTML = '';
      return;
    }

    const cantTrofeos = trofeosDesbloqueados.length;
    const tieneAlgunGrafico = config.switch_fuerza || config.switch_hibrido || config.switch_mediciones || config.switch_actividad_extra;

    const tabs = [
      config.switch_fuerza && { key: 'fuerza', label: 'Fuerza' },
      config.switch_hibrido && { key: 'hibrido', label: 'Híbrido' },
      config.switch_actividad_extra && { key: 'actividad_extra', label: 'Actividad Extra' },
      config.switch_nutricion && { key: 'nutricion', label: 'Nutrición' },
      config.switch_mediciones && { key: 'mediciones', label: 'Mediciones' },
      tieneAlgunGrafico && { key: 'progreso', label: 'Progreso' },
      config.switch_gamificacion && { key: 'gamificacion', label: `Trofeos (${cantTrofeos})` }
    ].filter(Boolean);

    if (tabs.length > 0 && !tabs.some(t => t.key === tabActiva)) {
      tabActiva = tabs[0].key;
    }

    navEl.innerHTML = tabs.map(t => `
      <button type="button" data-tab-alumno="${esc(t.key)}" class="${tabActiva === t.key ? '' : 'secondary'}">
        ${esc(t.label)}
      </button>
    `).join('');

    navEl.querySelectorAll('[data-tab-alumno]').forEach(btn => {
      btn.onclick = () => {
        limpiarTodosCronometros();
        tabActiva = btn.dataset.tabAlumno;
        editandoFuerzaId = null;
        editandoHibridoId = null;
        feedback('');
        renderNav();
        renderContenido();
      };
    });
  }

  function renderContenido() {
    const cont = document.getElementById('alumno-contenido');

    if (!tieneConsentimientoFirmado()) {
      renderGateConsentimiento(cont);
      return;
    }

    if (tabActiva === 'fuerza') return renderModuloFuerza(cont);
    if (tabActiva === 'hibrido') return renderModuloHibrido(cont);
    if (tabActiva === 'actividad_extra') return renderModuloActividadExtra(cont);
    if (tabActiva === 'nutricion') return renderModuloNutricion(cont);
    if (tabActiva === 'mediciones') return renderModuloMediciones(cont);
    if (tabActiva === 'progreso') return renderModuloProgreso(cont);
    if (tabActiva === 'gamificacion') return renderModuloGamificacion(cont);

    cont.innerHTML = `
      <div class="card">
        <h3 style="margin-top:0;">Módulo en construcción</h3>
        <p style="opacity:0.75;">Esta sección va a estar disponible muy pronto.</p>
      </div>
    `;
  }

  // ==================== MÓDULO PROGRESO (GRÁFICOS) ====================
  function renderModuloProgreso(cont) {
    const bloques = [];

    // 1. Gráfico Fuerza (1RM de ejercicios con rm_estimado)
    if (config.switch_fuerza) {
      const conRM = historialFuerza.filter(r => r.rm_estimado != null && Number(r.rm_estimado) > 0);
      const ejerciciosUnicos = [...new Set(conRM.map(r => r.ejercicio).filter(Boolean))];
      if (!ejercicioProgresoFuerza || !ejerciciosUnicos.includes(ejercicioProgresoFuerza)) {
        ejercicioProgresoFuerza = ejerciciosUnicos[0] || '';
      }

      const puntosF = conRM
        .filter(r => r.ejercicio === ejercicioProgresoFuerza)
        .slice(0, 15)
        .reverse()
        .map(r => ({
          label: formatearDiaMes(r.creado_en),
          valor: Number(r.rm_estimado)
        }));

      const mejor1RM = puntosF.length ? Math.max(...puntosF.map(p => p.valor)) : null;

      bloques.push(`
        <div class="card">
          <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <h3 style="margin:0;">Fuerza — Evolución de 1RM</h3>
              ${mejor1RM ? `<small style="opacity:0.8;">Mejor marca: <strong>${mejor1RM} kg</strong></small>` : ''}
            </div>
            ${ejerciciosUnicos.length > 0 ? `
              <select id="sel-prog-fuerza" style="min-width:200px;">
                ${ejerciciosUnicos.map(ej => `<option value="${esc(ej)}" ${ej === ejercicioProgresoFuerza ? 'selected' : ''}>${esc(ej)}</option>`).join('')}
              </select>
            ` : ''}
          </div>
          ${ejerciciosUnicos.length === 0
            ? `<p style="opacity:0.75; margin:10px 0 0 0;">Registrá al menos una serie en un ejercicio ancla (hasta 10 reps) para ver tu curva de 1RM.</p>`
            : renderGraficoLineaSVG(puntosF, { color: '#22c55e', formatVal: (v) => `${v}kg` })
          }
        </div>
      `);
    }

    // 2. Gráfico Híbrido (tiempo en segundos o reps/metros)
    if (config.switch_hibrido) {
      const ejerciciosH = [...new Set(historialHibrido.map(r => r.ejercicio).filter(Boolean))];
      if (!ejercicioProgresoHibrido || !ejerciciosH.includes(ejercicioProgresoHibrido)) {
        ejercicioProgresoHibrido = ejerciciosH[0] || '';
      }

      const regsEjH = historialHibrido
        .filter(r => r.ejercicio === ejercicioProgresoHibrido)
        .slice(0, 15)
        .reverse();

      const usaTiempo = regsEjH.some(r => r.tiempo_segundos != null);
      const usaMetros = !usaTiempo && regsEjH.some(r => r.distancia_metros != null);

      const puntosH = regsEjH
        .map(r => {
          const val = usaTiempo ? r.tiempo_segundos : (usaMetros ? r.distancia_metros : r.repeticiones);
          return val != null ? { label: formatearDiaMes(r.creado_en), valor: Number(val) } : null;
        })
        .filter(Boolean);

      const formatH = usaTiempo
        ? (v) => formatearSegundos(v)
        : (usaMetros ? (v) => `${v}m` : (v) => `${v}r`);

      bloques.push(`
        <div class="card">
          <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <h3 style="margin:0;">Híbrido — Evolución de Marcas</h3>
            ${ejerciciosH.length > 0 ? `
              <select id="sel-prog-hibrido" style="min-width:200px;">
                ${ejerciciosH.map(ej => `<option value="${esc(ej)}" ${ej === ejercicioProgresoHibrido ? 'selected' : ''}>${esc(ej)}</option>`).join('')}
              </select>
            ` : ''}
          </div>
          ${ejerciciosH.length === 0
            ? `<p style="opacity:0.75; margin:10px 0 0 0;">Registrá tus primeras marcas en Híbrido para ver la evolución.</p>`
            : renderGraficoLineaSVG(puntosH, { color: '#38bdf8', formatVal: formatH })
          }
        </div>
      `);
    }

    // 3. Gráfico Mediciones (Peso corporal)
    if (config.switch_mediciones) {
      const puntosPeso = historialMediciones
        .filter(m => m.peso_kg != null)
        .slice(0, 15)
        .reverse()
        .map(m => ({
          label: formatearDiaMes(m.fecha),
          valor: Number(m.peso_kg)
        }));

      bloques.push(`
        <div class="card">
          <h3 style="margin:0;">Mediciones — Evolución de Peso</h3>
          ${puntosPeso.length === 0
            ? `<p style="opacity:0.75; margin:10px 0 0 0;">Cargá tus mediciones para ver la evolución de peso.</p>`
            : renderGraficoLineaSVG(puntosPeso, { color: '#f59e0b', formatVal: (v) => `${v}kg` })
          }
        </div>
      `);
    }

    // 4. Actividad Extra (últimos registros en barras simples)
    if (config.switch_actividad_extra) {
      const ultimasAct = historialActividad.slice(0, 7).reverse();
      const maxMin = Math.max(1, ...ultimasAct.map(a => Number(a.duracion_minutos) || 0));

      bloques.push(`
        <div class="card">
          <h3 style="margin:0 0 10px 0;">Actividad Extra — Minutos Recientes</h3>
          ${ultimasAct.length === 0 ? `
            <p style="opacity:0.75; margin:0;">Todavía no hay actividades extras registradas.</p>
          ` : `
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${ultimasAct.map(a => {
                const mins = Number(a.duracion_minutos) || 0;
                const pct = Math.round((mins / maxMin) * 100);
                return `
                  <div>
                    <div class="row" style="justify-content:space-between; font-size:0.86rem; margin-bottom:3px;">
                      <span>${esc(formatearDiaMes(a.fecha))} · ${esc(a.tipo_actividad)}</span>
                      <strong>${mins} min</strong>
                    </div>
                    <div style="height:8px; border-radius:999px; background:rgba(255,255,255,0.08); overflow:hidden;">
                      <div style="width:${pct}%; height:100%; background:#a855f7;"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `);
    }

    cont.innerHTML = bloques.join('');

    const selF = document.getElementById('sel-prog-fuerza');
    if (selF) {
      selF.onchange = () => {
        ejercicioProgresoFuerza = selF.value;
        renderModuloProgreso(cont);
      };
    }

    const selH = document.getElementById('sel-prog-hibrido');
    if (selH) {
      selH.onchange = () => {
        ejercicioProgresoHibrido = selH.value;
        renderModuloProgreso(cont);
      };
    }
  }

  // ==================== MÓDULO ACTIVIDAD EXTRA ====================
  function renderModuloActividadExtra(cont) {
    const minsSemana = historialActividad
      .filter(a => haceDias(a.fecha, 7))
      .reduce((acc, a) => acc + (Number(a.duracion_minutos) || 0), 0);

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h3 style="margin:0;">Registrar Actividad Extra</h3>
          <span class="badge">Últimos 7 días: ${minsSemana} min</span>
        </div>

        <form id="form-actividad-extra">
          <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="act-fecha" type="date" value="${hoyISO()}" required style="width:155px;" />
            <input id="act-tipo" type="text" list="lista-tipos-act" maxlength="80" placeholder="Actividad (ej: Caminata, Bici...)" required style="flex:1; min-width:180px;" />
            <datalist id="lista-tipos-act">
              <option value="Caminata"></option>
              <option value="Bicicleta"></option>
              <option value="Running"></option>
              <option value="Fútbol"></option>
              <option value="Natación"></option>
              <option value="Clase Funcional"></option>
              <option value="Movilidad / Elongación"></option>
            </datalist>
            <input id="act-duracion" type="number" step="1" min="1" max="600" placeholder="Minutos" required style="width:105px;" />
            <select id="act-intensidad" required style="width:130px;">
              <option value="Baja">Intensidad Baja</option>
              <option value="Media" selected>Intensidad Media</option>
              <option value="Alta">Intensidad Alta</option>
            </select>
            <input id="act-kcal" type="number" step="1" min="0" max="5000" placeholder="Kcal (opc.)" style="width:110px;" />
          </div>
          <button type="submit" id="btn-guardar-act">+ Guardar actividad</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Historial de Actividades</h3>
        ${historialActividad.length === 0 ? `
          <p style="opacity:0.75; margin:0;">Todavía no registraste actividades extras.</p>
        ` : `
          <div style="display:flex; flex-direction:column; gap:8px;">
            ${historialActividad.map(a => `
              <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:10px; border-radius:6px; background:rgba(255,255,255,0.04);">
                <div>
                  <strong>${esc(a.tipo_actividad)}</strong>
                  <small style="margin-left:8px; opacity:0.75;">${esc(formatearFechaCorta(a.fecha))}</small>
                </div>
                <div class="row" style="gap:6px; flex-wrap:wrap;">
                  <span class="badge">${esc(a.duracion_minutos)} min</span>
                  ${a.intensidad ? `<span class="badge">${esc(a.intensidad)}</span>` : ''}
                  ${a.calorias_estimadas != null ? `<span class="badge">${esc(a.calorias_estimadas)} kcal</span>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;

    document.getElementById('form-actividad-extra').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-guardar-act');
      const kcalVal = document.getElementById('act-kcal').value.trim();

      btn.disabled = true;
      const { error } = await supabase
        .from('checkin_actividad')
        .insert({
          alumno_id: perfilAlumno.id,
          fecha: document.getElementById('act-fecha').value,
          tipo_actividad: document.getElementById('act-tipo').value.trim(),
          duracion_minutos: parseInt(document.getElementById('act-duracion').value, 10),
          intensidad: document.getElementById('act-intensidad').value,
          calorias_estimadas: kcalVal !== '' ? parseInt(kcalVal, 10) : null
        });
      btn.disabled = false;

      if (error) return feedback(`Error al guardar actividad: ${error.message}`, true);

      await cargarDatos();
      feedback('Actividad extra registrada.');
      renderModuloActividadExtra(cont);
    };
  }

  // ==================== MÓDULO NUTRICIÓN ====================
  function renderModuloNutricion(cont) {
    const comidasSemana = historialComidas.filter(c => haceDias(c.fecha, 7));

    const pautasHtml = (() => {
      if (!planNutricion?.pautas) return '';
      if (Array.isArray(planNutricion.pautas)) {
        return `<ul style="margin:8px 0 0 18px; padding:0; font-size:0.9rem; opacity:0.85;">${planNutricion.pautas.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`;
      }
      if (typeof planNutricion.pautas === 'object') {
        return `<div style="margin-top:8px; font-size:0.9rem; opacity:0.85;">${Object.entries(planNutricion.pautas).map(([k, v]) => `<div><strong>${esc(k)}:</strong> ${esc(v)}</div>`).join('')}</div>`;
      }
      return `<p style="margin:8px 0 0 0; font-size:0.9rem; opacity:0.85;">${esc(planNutricion.pautas)}</p>`;
    })();

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <h3 style="margin:0;">Mi Plan Nutricional</h3>
          ${comidasSemana.length > 0 ? `<button type="button" id="btn-compartir-nutri" class="secondary">📤 Compartir semana</button>` : ''}
        </div>

        ${planNutricion ? `
          <div class="row" style="gap:8px; flex-wrap:wrap; margin-top:10px;">
            ${planNutricion.meta_calorica ? `<span class="badge">Meta: ${esc(planNutricion.meta_calorica)} kcal</span>` : ''}
            ${planNutricion.proteinas_g ? `<span class="badge">Prot: ${esc(planNutricion.proteinas_g)} g</span>` : ''}
            ${planNutricion.carbohidratos_g ? `<span class="badge">Carbs: ${esc(planNutricion.carbohidratos_g)} g</span>` : ''}
            ${planNutricion.grasas_g ? `<span class="badge">Grasas: ${esc(planNutricion.grasas_g)} g</span>` : ''}
          </div>
          ${pautasHtml}
        ` : `
          <p style="opacity:0.75; margin:8px 0 0 0; font-size:0.92rem;">
            Todavía no tenés un plan cargado por tu nutricionista, pero ya podés registrar tus comidas diarias abajo.
          </p>
        `}
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Check-in Diario de Comidas</h3>
        <form id="form-checkin-comidas">
          <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="nut-fecha" type="date" value="${hoyISO()}" required style="width:155px;" />
            <input id="nut-cumplidas" type="number" step="1" min="0" max="10" placeholder="Comidas cumplidas" required style="width:165px;" />
            <input id="nut-total" type="number" step="1" min="1" max="10" value="4" placeholder="Total objetivo" required style="width:135px;" />
            <input id="nut-kcal" type="number" step="1" min="0" max="10000" placeholder="Kcal reales (opc.)" style="width:150px;" />
          </div>
          <div class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
            <input id="nut-obs" type="text" maxlength="300" placeholder="Notas del día (qué comiste, hambre, hidratación...)" style="flex:1; min-width:200px;" />
            <button type="submit" id="btn-guardar-comidas">+ Guardar check-in</button>
          </div>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Historial de Check-ins</h3>
        ${historialComidas.length === 0 ? `
          <p style="opacity:0.75; margin:0;">Todavía no registraste check-ins de comidas.</p>
        ` : `
          <div style="display:flex; flex-direction:column; gap:8px;">
            ${historialComidas.map(c => {
              const desvioTxt = c.desvio_calorico != null
                ? `${c.desvio_calorico > 0 ? '+' : ''}${c.desvio_calorico} kcal`
                : '';
              return `
                <div style="padding:10px; border-radius:6px; background:rgba(255,255,255,0.04);">
                  <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <strong>${esc(formatearFechaCorta(c.fecha))}</strong>
                    <div class="row" style="gap:6px; flex-wrap:wrap;">
                      <span class="badge">${esc(c.comidas_cumplidas)}/${esc(c.total_comidas_plan || '-')} comidas</span>
                      ${c.calorias_reales != null ? `<span class="badge">${esc(c.calorias_reales)} kcal</span>` : ''}
                      ${desvioTxt ? `<span class="badge">Desvío: ${esc(desvioTxt)}</span>` : ''}
                    </div>
                  </div>
                  ${c.observaciones ? `<small style="display:block; margin-top:4px; opacity:0.8;">${esc(c.observaciones)}</small>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    const btnCompartir = document.getElementById('btn-compartir-nutri');
    if (btnCompartir) {
      btnCompartir.onclick = async () => {
        const lineas = comidasSemana.map(c => {
          const kcal = c.calorias_reales != null ? ` · ${c.calorias_reales} kcal` : '';
          const obs = c.observaciones ? ` (${c.observaciones})` : '';
          return `- ${formatearFechaCorta(c.fecha)}: ${c.comidas_cumplidas}/${c.total_comidas_plan || '-'} comidas${kcal}${obs}`;
        });
        const texto = `Resumen semanal de alimentación — ${perfilAlumno.nombre}\n${lineas.join('\n')}`;

        if (navigator.share) {
          try {
            await navigator.share({ title: 'Resumen Nutricional', text: texto });
            return;
          } catch (_) {}
        }
        try {
          await navigator.clipboard.writeText(texto);
          feedback('Resumen semanal copiado al portapapeles. Pegalo en WhatsApp para enviárselo a tu nutricionista.');
        } catch (_) {
          feedback('No se pudo copiar automáticamente. Probá desde el celular con el botón compartir.', true);
        }
      };
    }

    document.getElementById('form-checkin-comidas').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-guardar-comidas');
      const kcalVal = document.getElementById('nut-kcal').value.trim();
      const kcalReales = kcalVal !== '' ? parseInt(kcalVal, 10) : null;
      const desvio = (kcalReales != null && planNutricion?.meta_calorica)
        ? kcalReales - Number(planNutricion.meta_calorica)
        : null;

      btn.disabled = true;
      const { error } = await supabase
        .from('checkin_comidas')
        .insert({
          alumno_id: perfilAlumno.id,
          plan_nutricion_id: planNutricion?.id || null,
          fecha: document.getElementById('nut-fecha').value,
          comidas_cumplidas: parseInt(document.getElementById('nut-cumplidas').value, 10),
          total_comidas_plan: parseInt(document.getElementById('nut-total').value, 10),
          calorias_reales: kcalReales,
          desvio_calorico: desvio,
          observaciones: document.getElementById('nut-obs').value.trim() || null
        });
      btn.disabled = false;

      if (error) return feedback(`Error al guardar check-in: ${error.message}`, true);

      await cargarDatos();
      feedback('Check-in de comidas guardado.');
      renderModuloNutricion(cont);
    };
  }

  // ==================== GATE OBLIGATORIO DE CONSENTIMIENTO ====================
  function renderGateConsentimiento(cont) {
    cont.innerHTML = `
      <div class="card" style="max-width:640px; margin:20px auto;">
        <span class="badge" style="margin-bottom:8px; display:inline-block;">Paso único antes de empezar</span>
        <h3 style="margin:4px 0 8px 0;">Declaración y Consentimiento de Salud</h3>
        <p style="opacity:0.85; font-size:0.93rem; margin-top:0;">
          Antes de acceder a tu plan de entrenamiento, completá esta declaración breve. Solo te lo pedimos esta primera vez (después podés actualizarlo cuando quieras desde la pestaña <strong>Mediciones</strong>).
        </p>

        <form id="form-gate-salud">
          <div class="row" style="gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="gate-lesiones" type="text" maxlength="250" value="${esc(consentimientoSalud?.lesiones_patologias || '')}" placeholder="Lesiones, cirugías o patologías (opcional)" style="width:100%;" />
          </div>
          <div class="row" style="gap:10px; flex-wrap:wrap; margin-bottom:12px;">
            <input id="gate-medicacion" type="text" maxlength="250" value="${esc(consentimientoSalud?.medicacion || '')}" placeholder="Medicación habitual (opcional)" style="width:100%;" />
          </div>

          <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:16px; font-size:0.93rem;">
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
              <input id="gate-apto" type="checkbox" ${consentimientoSalud?.apto_medico_vigente ? 'checked' : ''} />
              Cuento con apto médico vigente
            </label>
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
              <input id="gate-acepto" type="checkbox" required />
              Declaro que los datos son verídicos y acepto el consentimiento informado para entrenar
            </label>
          </div>

          <button type="submit" id="btn-gate-salud" style="width:100%;">✓ Firmar y entrar a mi plan</button>
        </form>
      </div>
    `;

    document.getElementById('form-gate-salud').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-gate-salud');
      if (!document.getElementById('gate-acepto').checked) {
        return feedback('Tenés que aceptar el consentimiento informado para continuar.', true);
      }

      const payload = {
        alumno_id: perfilAlumno.id,
        acepto_terminos: true,
        apto_medico_vigente: document.getElementById('gate-apto').checked,
        lesiones_patologias: document.getElementById('gate-lesiones').value.trim() || null,
        medicacion: document.getElementById('gate-medicacion').value.trim() || null,
        firmado_en: new Date().toISOString(),
        actualizado_en: new Date().toISOString()
      };

      btn.disabled = true;
      const { error } = await supabase
        .from('consentimientos_salud')
        .upsert(payload, { onConflict: 'alumno_id' });
      btn.disabled = false;

      if (error) return feedback(`Error al guardar consentimiento: ${error.message}`, true);

      await cargarDatos();
      renderNav();
      feedback('¡Listo! Consentimiento registrado. Ya podés entrenar.');
      renderContenido();
    };
  }

  // ==================== MÓDULO MEDICIONES Y SALUD ====================
  function renderModuloMediciones(cont) {
    const firmado = tieneConsentimientoFirmado();

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h3 style="margin:0;">Declaración y Consentimiento de Salud</h3>
          <span class="badge">${firmado ? `✓ Firmado (${esc(formatearFechaCorta(consentimientoSalud.firmado_en))})` : '⚠ Pendiente'}</span>
        </div>

        <form id="form-consentimiento-salud">
          <div class="row" style="gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="sal-lesiones" type="text" maxlength="250" value="${esc(consentimientoSalud?.lesiones_patologias || '')}" placeholder="Lesiones, cirugías o patologías (opcional)" style="flex:1; min-width:220px;" />
            <input id="sal-medicacion" type="text" maxlength="250" value="${esc(consentimientoSalud?.medicacion || '')}" placeholder="Medicación habitual (opcional)" style="flex:1; min-width:220px;" />
          </div>

          <div class="row" style="gap:16px; flex-wrap:wrap; align-items:center; margin-bottom:12px; font-size:0.92rem;">
            <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
              <input id="sal-apto" type="checkbox" ${consentimientoSalud?.apto_medico_vigente ? 'checked' : ''} />
              Cuento con apto médico vigente
            </label>
            <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
              <input id="sal-acepto" type="checkbox" ${firmado ? 'checked' : ''} required />
              Declaro que los datos son verídicos y acepto el consentimiento informado para entrenar
            </label>
          </div>

          <button type="submit" id="btn-guardar-salud">Actualizar declaración</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Registrar Medición</h3>
        <form id="form-nueva-medicion">
          <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="med-fecha" type="date" value="${hoyISO()}" required style="width:155px;" />
            <input id="med-peso" type="number" step="0.1" min="20" max="300" placeholder="Peso (kg)" required style="width:120px;" />
            <input id="med-cintura" type="number" step="0.1" min="30" max="200" placeholder="Cintura (cm)" style="width:125px;" />
            <input id="med-cadera" type="number" step="0.1" min="30" max="200" placeholder="Cadera (cm)" style="width:125px;" />
            <input id="med-brazo" type="number" step="0.1" min="15" max="80" placeholder="Brazo (cm)" style="width:120px;" />
            <input id="med-muslo" type="number" step="0.1" min="25" max="120" placeholder="Muslo (cm)" style="width:120px;" />
            <input id="med-pecho" type="number" step="0.1" min="40" max="200" placeholder="Pecho (cm)" style="width:120px;" />
          </div>
          <div class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
            <input id="med-obs" type="text" maxlength="250" placeholder="Observaciones (ej: en ayunas, mañana...)" style="flex:1; min-width:200px;" />
            <button type="submit" id="btn-guardar-medicion">+ Guardar medición</button>
          </div>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Historial de Mediciones</h3>
        ${historialMediciones.length === 0 ? `
          <p style="opacity:0.75; margin:0;">Todavía no tenés mediciones registradas.</p>
        ` : `
          <div style="display:flex; flex-direction:column; gap:10px;">
            ${historialMediciones.map((m, idx) => {
              const anterior = historialMediciones[idx + 1];
              let deltaHtml = '';
              if (anterior && m.peso_kg != null && anterior.peso_kg != null) {
                const diff = Math.round((Number(m.peso_kg) - Number(anterior.peso_kg)) * 10) / 10;
                const signo = diff > 0 ? '+' : '';
                deltaHtml = `<small style="margin-left:6px; opacity:0.8;">(${signo}${diff} kg)</small>`;
              }

              const perims = m.perimetros && typeof m.perimetros === 'object'
                ? Object.entries(m.perimetros)
                    .filter(([, v]) => v != null && v !== '')
                    .map(([k, v]) => `${k}: ${v} cm`)
                : [];

              return `
                <div style="padding:10px; border-radius:6px; background:rgba(255,255,255,0.04);">
                  <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div>
                      <strong>${esc(formatearFechaCorta(m.fecha))}</strong>
                      ${m.peso_kg != null ? ` · <span class="badge">${esc(m.peso_kg)} kg</span>${deltaHtml}` : ''}
                      ${m.masa_grasa_estimada != null ? ` · <span class="badge">Grasa: ${esc(m.masa_grasa_estimada)}%</span>` : ''}
                      ${m.masa_muscular_estimada != null ? ` · <span class="badge">Músculo: ${esc(m.masa_muscular_estimada)} kg</span>` : ''}
                    </div>
                    <small style="opacity:0.65;">Cargado por: ${esc(m.rol_registrador || 'alumno')}</small>
                  </div>
                  ${perims.length > 0 ? `<div style="margin-top:6px; font-size:0.88rem; opacity:0.85;">Perímetros: ${esc(perims.join(' · '))}</div>` : ''}
                  ${m.observaciones ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(m.observaciones)}</small>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    const formSalud = document.getElementById('form-consentimiento-salud');
    if (formSalud) {
      formSalud.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-salud');
        if (!document.getElementById('sal-acepto').checked) {
          return feedback('Tenés que aceptar el consentimiento informado para guardarlo.', true);
        }

        const payload = {
          alumno_id: perfilAlumno.id,
          acepto_terminos: true,
          apto_medico_vigente: document.getElementById('sal-apto').checked,
          lesiones_patologias: document.getElementById('sal-lesiones').value.trim() || null,
          medicacion: document.getElementById('sal-medicacion').value.trim() || null,
          actualizado_en: new Date().toISOString()
        };

        btn.disabled = true;
        const { error } = await supabase
          .from('consentimientos_salud')
          .upsert(payload, { onConflict: 'alumno_id' });
        btn.disabled = false;

        if (error) return feedback(`Error al actualizar consentimiento: ${error.message}`, true);

        await cargarDatos();
        feedback('Declaración de salud actualizada correctamente.');
        renderModuloMediciones(cont);
      };
    }

    const formMed = document.getElementById('form-nueva-medicion');
    if (formMed) {
      formMed.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-medicion');
        const fecha = document.getElementById('med-fecha').value;
        const peso = Number(document.getElementById('med-peso').value);
        const obs = document.getElementById('med-obs').value.trim() || null;

        const perimetros = {};
        const camposPerim = [
          ['Cintura', 'med-cintura'],
          ['Cadera', 'med-cadera'],
          ['Brazo', 'med-brazo'],
          ['Muslo', 'med-muslo'],
          ['Pecho', 'med-pecho']
        ];
        camposPerim.forEach(([label, id]) => {
          const val = document.getElementById(id).value.trim();
          if (val !== '') perimetros[label] = Number(val);
        });

        btn.disabled = true;
        const { error } = await supabase
          .from('mediciones')
          .insert({
            alumno_id: perfilAlumno.id,
            registrado_por_id: perfilAlumno.id,
            rol_registrador: 'alumno',
            fecha,
            peso_kg: peso,
            perimetros: Object.keys(perimetros).length > 0 ? perimetros : null,
            observaciones: obs
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar medición: ${error.message}`, true);

        await cargarDatos();
        feedback('Medición registrada correctamente.');
        renderModuloMediciones(cont);
      };
    }
  }

  // ==================== MÓDULO GAMIFICACIÓN / TROFEOS ====================
  function renderModuloGamificacion(cont) {
    const stats = calcularEstadisticasAlumno();
    const mapaDesbloqueados = new Map(trofeosDesbloqueados.map(t => [t.trofeo_id, t]));
    const total = catalogoTrofeos.length;
    const ganados = catalogoTrofeos.filter(t => mapaDesbloqueados.has(t.id)).length;
    const porcentaje = total > 0 ? Math.round((ganados / total) * 100) : 0;

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div>
            <h3 style="margin:0 0 4px 0;">Vitrina de Trofeos</h3>
            <small style="opacity:0.8;">Desbloqueados: <strong>${ganados} de ${total}</strong> (${porcentaje}%)</small>
          </div>
          <div class="row" style="gap:8px; flex-wrap:wrap;">
            <span class="badge">Sesiones: ${stats.totalSesiones}</span>
            <span class="badge">Días activos: ${stats.diasDistintos}</span>
            ${stats.max1RM > 0 ? `<span class="badge">Mejor 1RM: ${stats.max1RM} kg</span>` : ''}
          </div>
        </div>

        <div style="margin-top:12px; height:10px; border-radius:999px; background:rgba(255,255,255,0.08); overflow:hidden;">
          <div style="width:${porcentaje}%; height:100%; background:#22c55e; transition:width 0.3s ease;"></div>
        </div>
      </div>

      ${total === 0 ? `
        <div class="card">
          <p style="opacity:0.75; margin:0;">Todavía no hay trofeos cargados en el catálogo.</p>
        </div>
      ` : `
        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:12px;">
          ${catalogoTrofeos.map(t => {
            const logro = mapaDesbloqueados.get(t.id);
            const desbloqueado = !!logro;
            const icono = t.url_trofeo || '🏆';

            return `
              <div class="card" style="margin:0; opacity:${desbloqueado ? '1' : '0.55'}; border:${desbloqueado ? '1px solid rgba(34,197,94,0.5)' : '1px solid rgba(255,255,255,0.08)'};">
                <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:8px;">
                  <span style="font-size:1.8rem;">${esc(icono)}</span>
                  <span class="badge">${desbloqueado ? '✓ Desbloqueado' : '🔒 Bloqueado'}</span>
                </div>
                <h4 style="margin:0 0 4px 0;">${esc(t.nombre)}</h4>
                <p style="margin:0 0 8px 0; font-size:0.88rem; opacity:0.85;">${esc(t.descripcion || '')}</p>
                ${desbloqueado
                  ? `<small style="opacity:0.7;">Obtenido el ${esc(formatearFechaCorta(logro.desbloqueado_en))}</small>`
                  : `<small style="opacity:0.6;">Seguí entrenando para destrabarlo</small>`
                }
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  }

  // ==================== MÓDULO FUERZA ====================
  function renderModuloFuerza(cont) {
    const dias = obtenerDiasOrdenados(rutinasFuerza);

    if (dias.length === 0) {
      cont.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0;">Módulo de Fuerza</h3>
          <p style="opacity:0.75;">Todavía no tenés ejercicios asignados. Pedile a tu instructor que cargue tu rutina.</p>
        </div>
      `;
      return;
    }

    const itemsDia = rutinasFuerza.filter(r => (r.dia || 'Día 1') === diaActivoFuerza);
    const diaObj = dias.find(d => d.dia === diaActivoFuerza) || { dia: diaActivoFuerza, dia_num: 1 };

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="badge">Hoy toca: ${esc(diaHoyTocaFuerza)}</span>
            ${ultimaSesionFuerza ? `<small style="margin-left:8px; opacity:0.75;">Última sesión: ${esc(ultimaSesionFuerza.dia)}</small>` : ''}
          </div>
          ${config.sede?.nombre ? `<small style="opacity:0.75;">Sede: ${esc(config.sede.nombre)}</small>` : ''}
        </div>

        <div class="row" style="gap:8px; flex-wrap:wrap;">
          ${dias.map(d => `
            <button type="button" data-select-dia-f="${esc(d.dia)}" class="${d.dia === diaActivoFuerza ? '' : 'secondary'}">
              ${esc(d.dia)}${d.dia === diaHoyTocaFuerza ? ' ★' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      ${itemsDia.map(item => {
        const video = item.catalogo?.video_url || item.catalogo?.url_media || '';
        const esAncla = !!item.catalogo?.es_ancla;

        const regsEj = historialFuerza.filter(
          r => r.rutina_id === item.id || (r.ejercicio || '').toLowerCase() === (item.ejercicio || '').toLowerCase()
        );
        const registroHoy = regsEj.find(r => esHoy(r.creado_en));
        const ultimaAnterior = regsEj.find(r => !esHoy(r.creado_en));

        const msRestantes = registroHoy ? msRestantesEdicion(registroHoy.creado_en) : 0;
        const puedeEditar = !!registroHoy && msRestantes > 0;
        const estaEditando = !!registroHoy && editandoFuerzaId === registroHoy.id && puedeEditar;
        const minRestantes = Math.ceil(msRestantes / 60000);

        let bloqueCargaHtml = '';

        if (!registroHoy) {
          bloqueCargaHtml = `
            <form class="form-serie-fuerza row" data-rutina-id="${esc(item.id)}" data-ejercicio="${esc(item.ejercicio)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="peso_kg" type="number" step="0.5" min="0" placeholder="Peso (kg)" required style="width:110px;" />
              <input name="reps" type="number" step="1" min="1" max="100" placeholder="Reps" required style="width:90px;" />
              <button type="submit">+ Guardar Top Set</button>
            </form>
          `;
        } else if (estaEditando) {
          bloqueCargaHtml = `
            <form class="form-editar-fuerza row" data-registro-id="${esc(registroHoy.id)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="peso_kg" type="number" step="0.5" min="0" value="${esc(registroHoy.peso_kg)}" required style="width:110px;" />
              <input name="reps" type="number" step="1" min="1" max="100" value="${esc(registroHoy.reps)}" required style="width:90px;" />
              <button type="submit">Guardar cambios</button>
              <button type="button" class="secondary btn-cancelar-edicion-f">Cancelar</button>
            </form>
          `;
        } else {
          bloqueCargaHtml = `
            <div class="row" style="margin-top:12px; gap:10px; align-items:center; flex-wrap:wrap;">
              <span class="badge">
                ✓ Registrado hoy: ${esc(registroHoy.peso_kg)} kg × ${esc(registroHoy.reps)} reps${registroHoy.rm_estimado ? ` (1RM: ${esc(registroHoy.rm_estimado)})` : ''}
              </span>
              ${puedeEditar
                ? `<button type="button" class="secondary btn-editar-fuerza" data-registro-id="${esc(registroHoy.id)}">Editar (${minRestantes} min)</button>`
                : `<small style="opacity:0.65;">Bloqueado hasta mañana</small>`
              }
            </div>
          `;
        }

        return `
          <div class="card" style="margin-bottom:12px;">
            <div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
              <div>
                <h4 style="margin:0 0 4px 0;">
                  ${esc(item.ejercicio)}
                  ${esAncla ? '<span class="badge" style="margin-left:6px;">★ Ancla</span>' : ''}
                </h4>
                <div class="row" style="gap:10px; flex-wrap:wrap; font-size:0.9rem; opacity:0.85;">
                  ${item.series ? `<span><strong>Series:</strong> ${esc(item.series)}</span>` : ''}
                  ${item.objetivo ? `<span><strong>Reps:</strong> ${esc(item.objetivo)}</span>` : ''}
                  ${item.intensidad ? `<span><strong>RIR/Carga:</strong> ${esc(item.intensidad)}</span>` : ''}
                </div>
                ${item.notas ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(item.notas)}</small>` : ''}
              </div>
              ${video ? `
                <a href="${esc(video)}" target="_blank" rel="noopener noreferrer">
                  <button type="button" class="secondary">Ver técnica</button>
                </a>
              ` : ''}
            </div>

            ${ultimaAnterior ? `
              <div style="margin-top:10px; padding:8px 10px; border-radius:6px; background:rgba(255,255,255,0.04); font-size:0.88rem;">
                <strong>Última sesión:</strong> ${esc(ultimaAnterior.peso_kg)} kg × ${esc(ultimaAnterior.reps)} reps
                ${ultimaAnterior.rm_estimado ? ` · <span class="badge">1RM est: ${esc(ultimaAnterior.rm_estimado)} kg</span>` : ''}
              </div>
            ` : ''}

            ${bloqueCargaHtml}
          </div>
        `;
      }).join('')}

      <div class="card">
        <h4 style="margin-top:0;">Finalizar ${esc(diaActivoFuerza)}</h4>
        <form id="form-cerrar-sesion-f" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="ses-rpe-f" required style="min-width:160px;">
            <option value="">RPE de la sesión (1-10)...</option>
            ${[1,2,3,4,5,6,7,8,9,10].map(n => `<option value="${n}">RPE ${n}</option>`).join('')}
          </select>
          <input id="ses-notas-f" type="text" maxlength="250" placeholder="Notas opcionales (cómo te sentiste, molestias...)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion-f">✓ Finalizar sesión</button>
        </form>
      </div>
    `;

    cont.querySelectorAll('[data-select-dia-f]').forEach(btn => {
      btn.onclick = () => {
        diaActivoFuerza = btn.dataset.selectDiaF;
        editandoFuerzaId = null;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.form-serie-fuerza').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = form.querySelector('button[type="submit"]');
        const peso = Number(form.elements.peso_kg.value);
        const reps = parseInt(form.elements.reps.value, 10);
        const rm = calcular1RM(peso, reps);

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_fuerza')
          .insert({
            alumno_id: perfilAlumno.id,
            rutina_id: form.dataset.rutinaId,
            dia: diaActivoFuerza,
            ejercicio: form.dataset.ejercicio,
            peso_kg: peso,
            reps,
            rm_estimado: rm
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar: ${error.message}`, true);

        await cargarDatos();
        renderNav();
        feedback('Top Set guardado. Tenés 5 minutos si necesitás corregirlo.');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.btn-editar-fuerza').forEach(btn => {
      btn.onclick = () => {
        editandoFuerzaId = btn.dataset.registroId;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.btn-cancelar-edicion-f').forEach(btn => {
      btn.onclick = () => {
        editandoFuerzaId = null;
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.form-editar-fuerza').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const regId = form.dataset.registroId;
        const regActual = historialFuerza.find(r => r.id === regId);

        if (!regActual || msRestantesEdicion(regActual.creado_en) <= 0) {
          editandoFuerzaId = null;
          feedback('Se venció la ventana de 5 minutos para editar este registro.', true);
          renderModuloFuerza(cont);
          return;
        }

        const btn = form.querySelector('button[type="submit"]');
        const peso = Number(form.elements.peso_kg.value);
        const reps = parseInt(form.elements.reps.value, 10);
        const rm = calcular1RM(peso, reps);

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_fuerza')
          .update({ peso_kg: peso, reps, rm_estimado: rm })
          .eq('id', regId);
        btn.disabled = false;

        if (error) return feedback(`Error al actualizar: ${error.message}`, true);

        editandoFuerzaId = null;
        await cargarDatos();
        renderNav();
        feedback('Registro actualizado correctamente.');
        renderModuloFuerza(cont);
      };
    });

    const formCerrar = document.getElementById('form-cerrar-sesion-f');
    if (formCerrar) {
      formCerrar.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-cerrar-sesion-f');
        const rpe = parseInt(document.getElementById('ses-rpe-f').value, 10);
        const notas = document.getElementById('ses-notas-f').value.trim() || null;

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_sesiones')
          .insert({
            alumno_id: perfilAlumno.id,
            modulo: 'fuerza',
            dia: diaObj.dia,
            dia_num: diaObj.dia_num,
            rpe,
            notas
          });
        btn.disabled = false;

        if (error) return feedback(`Error al finalizar sesión: ${error.message}`, true);

        editandoFuerzaId = null;
        await cargarDatos();
        renderNav();
        diaActivoFuerza = diaHoyTocaFuerza;
        feedback(`¡Sesión de Fuerza completada! Próxima: ${diaHoyTocaFuerza}.`);
        renderModuloFuerza(cont);
      };
    }
  }

  // ==================== MÓDULO HÍBRIDO ====================
  function renderModuloHibrido(cont) {
    limpiarTodosCronometros();
    const dias = obtenerDiasOrdenados(rutinasHibrido);

    if (dias.length === 0) {
      cont.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0;">Módulo Híbrido</h3>
          <p style="opacity:0.75;">Todavía no tenés bloques híbridos asignados. Pedile a tu instructor que cargue tu rutina.</p>
        </div>
      `;
      return;
    }

    const itemsDia = rutinasHibrido.filter(r => (r.dia || 'Día 1') === diaActivoHibrido);
    const diaObj = dias.find(d => d.dia === diaActivoHibrido) || { dia: diaActivoHibrido, dia_num: 1 };

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="badge">Hoy toca: ${esc(diaHoyTocaHibrido)}</span>
            ${ultimaSesionHibrido ? `<small style="margin-left:8px; opacity:0.75;">Última sesión: ${esc(ultimaSesionHibrido.dia)}</small>` : ''}
          </div>
          ${config.sede?.nombre ? `<small style="opacity:0.75;">Sede: ${esc(config.sede.nombre)}</small>` : ''}
        </div>

        <div class="row" style="gap:8px; flex-wrap:wrap;">
          ${dias.map(d => `
            <button type="button" data-select-dia-h="${esc(d.dia)}" class="${d.dia === diaActivoHibrido ? '' : 'secondary'}">
              ${esc(d.dia)}${d.dia === diaHoyTocaHibrido ? ' ★' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      ${itemsDia.map(item => {
        const video = item.catalogo?.video_url || item.catalogo?.url_media || '';

        const regsBloque = historialHibrido.filter(
          r => r.rutina_id === item.id || (r.ejercicio || '').toLowerCase() === (item.ejercicio || '').toLowerCase()
        );
        const registroHoy = regsBloque.find(r => esHoy(r.creado_en));
        const ultimaAnterior = regsBloque.find(r => !esHoy(r.creado_en));

        const msRestantes = registroHoy ? msRestantesEdicion(registroHoy.creado_en) : 0;
        const puedeEditar = !!registroHoy && msRestantes > 0;
        const estaEditando = !!registroHoy && editandoHibridoId === registroHoy.id && puedeEditar;
        const minRestantes = Math.ceil(msRestantes / 60000);

        let bloqueCargaHtml = '';

        if (!registroHoy) {
          bloqueCargaHtml = `
            <form class="form-hibrido row" data-rutina-id="${esc(item.id)}" data-ejercicio-id="${esc(item.ejercicio_id || '')}" data-ejercicio="${esc(item.ejercicio)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <button type="button" class="secondary btn-crono-toggle" data-crono-id="${esc(item.id)}">⏱ Iniciar</button>
              <button type="button" class="secondary btn-crono-reset" data-crono-id="${esc(item.id)}" title="Reiniciar cronómetro">↺</button>
              <input name="tiempo" type="text" maxlength="10" placeholder="Tiempo (0:00)" style="width:120px;" />
              <input name="distancia_metros" type="number" step="1" min="0" placeholder="Metros" style="width:100px;" />
              <input name="repeticiones" type="number" step="1" min="0" placeholder="Reps / Rondas" style="width:120px;" />
              <button type="submit">+ Guardar marca</button>
            </form>
          `;
        } else if (estaEditando) {
          bloqueCargaHtml = `
            <form class="form-editar-hibrido row" data-registro-id="${esc(registroHoy.id)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="tiempo" type="text" maxlength="10" value="${esc(formatearSegundos(registroHoy.tiempo_segundos))}" placeholder="Tiempo (mm:ss)" style="width:120px;" />
              <input name="distancia_metros" type="number" step="1" min="0" value="${esc(registroHoy.distancia_metros ?? '')}" placeholder="Metros" style="width:100px;" />
              <input name="repeticiones" type="number" step="1" min="0" value="${esc(registroHoy.repeticiones ?? '')}" placeholder="Reps / Rondas" style="width:120px;" />
              <button type="submit">Guardar cambios</button>
              <button type="button" class="secondary btn-cancelar-edicion-h">Cancelar</button>
            </form>
          `;
        } else {
          bloqueCargaHtml = `
            <div class="row" style="margin-top:12px; gap:10px; align-items:center; flex-wrap:wrap;">
              <span class="badge">✓ Registrado hoy: ${esc(resumenMarcaHibrido(registroHoy))}</span>
              ${puedeEditar
                ? `<button type="button" class="secondary btn-editar-hibrido" data-registro-id="${esc(registroHoy.id)}">Editar (${minRestantes} min)</button>`
                : `<small style="opacity:0.65;">Bloqueado hasta mañana</small>`
              }
            </div>
          `;
        }

        return `
          <div class="card" style="margin-bottom:12px;">
            <div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
              <div>
                <h4 style="margin:0 0 4px 0;">${esc(item.ejercicio)}</h4>
                <div class="row" style="gap:10px; flex-wrap:wrap; font-size:0.9rem; opacity:0.85;">
                  ${item.series ? `<span><strong>Rondas/Bloques:</strong> ${esc(item.series)}</span>` : ''}
                  ${item.objetivo ? `<span><strong>Metros/Reps:</strong> ${esc(item.objetivo)}</span>` : ''}
                  ${item.intensidad ? `<span><strong>Formato/Ritmo:</strong> ${esc(item.intensidad)}</span>` : ''}
                </div>
                ${item.notas ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(item.notas)}</small>` : ''}
              </div>
              ${video ? `
                <a href="${esc(video)}" target="_blank" rel="noopener noreferrer">
                  <button type="button" class="secondary">Ver técnica</button>
                </a>
              ` : ''}
            </div>

            ${ultimaAnterior ? `
              <div style="margin-top:10px; padding:8px 10px; border-radius:6px; background:rgba(255,255,255,0.04); font-size:0.88rem;">
                <strong>Última marca:</strong> ${esc(resumenMarcaHibrido(ultimaAnterior))}
              </div>
            ` : ''}

            ${bloqueCargaHtml}
          </div>
        `;
      }).join('')}

      <div class="card">
        <h4 style="margin-top:0;">Finalizar ${esc(diaActivoHibrido)} (Híbrido)</h4>
        <form id="form-cerrar-sesion-h" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="ses-rpe-h" required style="min-width:160px;">
            <option value="">RPE de la sesión (1-10)...</option>
            ${[1,2,3,4,5,6,7,8,9,10].map(n => `<option value="${n}">RPE ${n}</option>`).join('')}
          </select>
          <input id="ses-notas-h" type="text" maxlength="250" placeholder="Notas opcionales (ritmo, sensaciones...)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion-h">✓ Finalizar sesión</button>
        </form>
      </div>
    `;

    cont.querySelectorAll('[data-select-dia-h]').forEach(btn => {
      btn.onclick = () => {
        diaActivoHibrido = btn.dataset.selectDiaH;
        editandoHibridoId = null;
        feedback('');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-crono-toggle').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.cronoId;
        const form = btn.closest('form');
        const inputTiempo = form.elements.tiempo;

        let c = cronometros.get(id);
        if (!c) {
          c = { acumuladoMs: 0, inicioMs: null, intervalId: null };
          cronometros.set(id, c);
        }

        if (c.inicioMs == null) {
          c.inicioMs = Date.now();
          btn.textContent = '⏸ Pausar';
          btn.classList.remove('secondary');

          const actualizar = () => {
            const totalSeg = Math.floor((c.acumuladoMs + (Date.now() - c.inicioMs)) / 1000);
            inputTiempo.value = formatearSegundos(totalSeg);
          };
          actualizar();
          c.intervalId = setInterval(actualizar, 250);
        } else {
          detenerCronometro(id);
          inputTiempo.value = formatearSegundos(Math.floor(c.acumuladoMs / 1000));
          btn.textContent = '⏱ Seguir';
          btn.classList.add('secondary');
        }
      };
    });

    cont.querySelectorAll('.btn-crono-reset').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.cronoId;
        const form = btn.closest('form');
        const btnToggle = form.querySelector('.btn-crono-toggle');

        detenerCronometro(id);
        cronometros.delete(id);
        form.elements.tiempo.value = '';
        if (btnToggle) {
          btnToggle.textContent = '⏱ Iniciar';
          btnToggle.classList.add('secondary');
        }
      };
    });

    cont.querySelectorAll('.form-hibrido').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const id = form.dataset.rutinaId;

        const c = cronometros.get(id);
        if (c && c.inicioMs != null) {
          detenerCronometro(id);
          form.elements.tiempo.value = formatearSegundos(Math.floor(c.acumuladoMs / 1000));
        }

        const tiempoSeg = parsearTiempoASegundos(form.elements.tiempo.value);
        if (Number.isNaN(tiempoSeg)) {
          return feedback('Formato de tiempo inválido. Usá mm:ss (ej: 4:30) o segundos (ej: 90).', true);
        }

        const distVal = form.elements.distancia_metros.value.trim();
        const repsVal = form.elements.repeticiones.value.trim();
        const distancia = distVal !== '' ? Number(distVal) : null;
        const reps = repsVal !== '' ? parseInt(repsVal, 10) : null;

        if (tiempoSeg === null && distancia === null && reps === null) {
          return feedback('Cargá al menos un dato (tiempo, metros o reps) para guardar.', true);
        }

        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        const { error } = await supabase
          .from('registro_hibrido')
          .insert({
            alumno_id: perfilAlumno.id,
            rutina_id: id,
            ejercicio_id: form.dataset.ejercicioId || null,
            dia: diaActivoHibrido,
            ejercicio: form.dataset.ejercicio,
            tiempo_segundos: tiempoSeg,
            distancia_metros: distancia,
            repeticiones: reps
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar marca híbrida: ${error.message}`, true);

        await cargarDatos();
        renderNav();
        feedback('Marca guardada. Tenés 5 minutos si necesitás corregirla.');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-editar-hibrido').forEach(btn => {
      btn.onclick = () => {
        editandoHibridoId = btn.dataset.registroId;
        feedback('');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-cancelar-edicion-h').forEach(btn => {
      btn.onclick = () => {
        editandoHibridoId = null;
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.form-editar-hibrido').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const regId = form.dataset.registroId;
        const regActual = historialHibrido.find(r => r.id === regId);

        if (!regActual || msRestantesEdicion(regActual.creado_en) <= 0) {
          editandoHibridoId = null;
          feedback('Se venció la ventana de 5 minutos para editar este registro.', true);
          renderModuloHibrido(cont);
          return;
        }

        const tiempoSeg = parsearTiempoASegundos(form.elements.tiempo.value);
        if (Number.isNaN(tiempoSeg)) {
          return feedback('Formato de tiempo inválido. Usá mm:ss (ej: 4:30) o segundos.', true);
        }

        const distVal = form.elements.distancia_metros.value.trim();
        const repsVal = form.elements.repeticiones.value.trim();
        const distancia = distVal !== '' ? Number(distVal) : null;
        const reps = repsVal !== '' ? parseInt(repsVal, 10) : null;

        if (tiempoSeg === null && distancia === null && reps === null) {
          return feedback('Cargá al menos un dato para actualizar.', true);
        }

        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        const { error } = await supabase
          .from('registro_hibrido')
          .update({
            tiempo_segundos: tiempoSeg,
            distancia_metros: distancia,
            repeticiones: reps
          })
          .eq('id', regId);
        btn.disabled = false;

        if (error) return feedback(`Error al actualizar: ${error.message}`, true);

        editandoHibridoId = null;
        await cargarDatos();
        renderNav();
        feedback('Marca actualizada correctamente.');
        renderModuloHibrido(cont);
      };
    });

    const formCerrar = document.getElementById('form-cerrar-sesion-h');
    if (formCerrar) {
      formCerrar.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-cerrar-sesion-h');
        const rpe = parseInt(document.getElementById('ses-rpe-h').value, 10);
        const notas = document.getElementById('ses-notas-h').value.trim() || null;

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_sesiones')
          .insert({
            alumno_id: perfilAlumno.id,
            modulo: 'hibrido',
            dia: diaObj.dia,
            dia_num: diaObj.dia_num,
            rpe,
            notas
          });
        btn.disabled = false;

        if (error) return feedback(`Error al finalizar sesión híbrida: ${error.message}`, true);

        editandoHibridoId = null;
        await cargarDatos();
        renderNav();
        diaActivoHibrido = diaHoyTocaHibrido;
        feedback(`¡Sesión Híbrida completada! Próxima: ${diaHoyTocaHibrido}.`);
        renderModuloHibrido(cont);
      };
    }
  }

  await cargarDatos();
  renderNav();
  renderContenido();
}
