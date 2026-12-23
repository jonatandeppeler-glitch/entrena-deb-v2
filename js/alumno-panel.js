import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

// Fórmula de Epley para 1RM estimado
const calcular1RM = (peso, reps) => {
  const p = Number(peso);
  const r = Number(reps);
  if (!p || !r || p <= 0 || r <= 0) return 0;
  if (r === 1) return Math.round(p * 10) / 10;
  return Math.round(p * (1 + r / 30) * 10) / 10;
};

export async function renderAlumnoPanel(container, perfilAlumno, onLogout) {
  let config = {};
  let rutinasFuerza = [];
  let diasAsignados = []; // [{ dia, dia_num, items: [] }]
  let diaHoyToca = null;
  let diaActivo = null;
  let mapaVideos = {};    // { nombreNormalizado: video_url }
  let ultimasCargas = {}; // { nombreNormalizado: { peso_kg, reps, rm_estimado } }
  let feedbackTimer = null;

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">Hola, ${esc(perfilAlumno.nombre)}</h2>
        <small style="opacity:0.75;">entrena.deb v2 — Portal del Alumno</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <div id="alumno-feedback"></div>
    <div id="alumno-contenido" class="card">Cargando tu entrenamiento...</div>
  `;

  document.getElementById('btn-salir').onclick = onLogout;

  const feedback = (texto, esError = false) => {
    const box = document.getElementById('alumno-feedback');
    if (feedbackTimer) clearTimeout(feedbackTimer);
    box.innerHTML = texto ? `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>` : '';
    if (texto) {
      feedbackTimer = setTimeout(() => { box.innerHTML = ''; }, 5000);
    }
  };

  async function cargarDatos() {
    const [resCfg, resRut, resSes, resFza, resCat] = await Promise.all([
      supabase
        .from('alumnos_config')
        .select('*, sede:sede_id(nombre)')
        .eq('alumno_id', perfilAlumno.id)
        .maybeSingle(),
      supabase
        .from('rutinas_asignadas')
        .select('*')
        .eq('alumno_id', perfilAlumno.id)
        .eq('modulo', 'fuerza')
        .eq('activo', true)
        .order('dia_num', { ascending: true })
        .order('orden', { ascending: true }),
      supabase
        .from('registro_sesiones')
        .select('dia, dia_num, creado_en')
        .eq('alumno_id', perfilAlumno.id)
        .eq('modulo', 'fuerza')
        .order('creado_en', { ascending: false })
        .limit(1),
      supabase
        .from('registro_fuerza')
        .select('ejercicio, peso_kg, reps, rm_estimado, creado_en')
        .eq('alumno_id', perfilAlumno.id)
        .order('creado_en', { ascending: false })
        .limit(200),
      supabase
        .from('catalogo_ejercicios')
        .select('nombre, video_url')
        .not('video_url', 'is', null)
    ]);

    const primerError = resCfg.error || resRut.error || resSes.error || resFza.error;
    if (primerError) {
      document.getElementById('alumno-contenido').innerHTML =
        `<p class="err">Error al cargar tus datos: ${esc(primerError.message)}</p>`;
      return;
    }

    config = resCfg.data || {};
    rutinasFuerza = resRut.data || [];

    // Mapear videos del catálogo por nombre en minúsculas
    mapaVideos = {};
    (resCat.data || []).forEach(e => {
      if (e.nombre && e.video_url) {
        mapaVideos[e.nombre.trim().toLowerCase()] = e.video_url;
      }
    });

    // Guardar la última carga registrada de cada ejercicio
    ultimasCargas = {};
    (resFza.data || []).forEach(r => {
      const k = (r.ejercicio || '').trim().toLowerCase();
      if (k && !ultimasCargas[k]) ultimasCargas[k] = r;
    });

    // Agrupar ejercicios por día asignado
    const mapaDias = new Map();
    diasAsignados = [];
    rutinasFuerza.forEach(item => {
      const clave = item.dia || 'Día 1';
      if (!mapaDias.has(clave)) {
        const g = { dia: clave, dia_num: item.dia_num || 0, items: [] };
        mapaDias.set(clave, g);
        diasAsignados.push(g);
      }
      mapaDias.get(clave).items.push(item);
    });

    // Calcular cuál es "Hoy toca" según la última sesión completada
    if (diasAsignados.length > 0) {
      const ultima = resSes.data?.[0];
      if (!ultima) {
        diaHoyToca = diasAsignados[0].dia;
      } else {
        const idxUltima = diasAsignados.findIndex(d => d.dia === ultima.dia);
        const idxSiguiente = idxUltima >= 0 ? (idxUltima + 1) % diasAsignados.length : 0;
        diaHoyToca = diasAsignados[idxSiguiente].dia;
      }
      if (!diaActivo || !diasAsignados.some(d => d.dia === diaActivo)) {
        diaActivo = diaHoyToca;
      }
    }

    renderVista();
  }

  function renderVista() {
    const cont = document.getElementById('alumno-contenido');

    if (!config.switch_fuerza) {
      cont.innerHTML = `
        <h3 style="margin-top:0;">Módulo de Fuerza desactivado</h3>
        <p style="opacity:0.8;">Tu instructor todavía no habilitó el módulo de Fuerza en tu cuenta.</p>
      `;
      return;
    }

    if (diasAsignados.length === 0) {
      cont.innerHTML = `
        <h3 style="margin-top:0;">Sin rutina asignada</h3>
        <p style="opacity:0.8;">Todavía no tenés ejercicios cargados en Fuerza. Avisale a tu instructor para que te asigne los días.</p>
      `;
      return;
    }

    const grupoActual = diasAsignados.find(d => d.dia === diaActivo) || diasAsignados[0];

    cont.innerHTML = `
      <!-- PESTAÑAS DE DÍAS CON LEYENDA "HOY TOCA" -->
      <div class="row" style="gap:10px; align-items:flex-end; flex-wrap:wrap; margin-bottom:18px;">
        ${diasAsignados.map(d => {
          const esHoy = d.dia === diaHoyToca;
          const esActivo = d.dia === grupoActual.dia;
          return `
            <div style="display:flex; flex-direction:column; align-items:center; gap:4px;">
              ${esHoy
                ? '<span class="badge" style="background:#22c55e; color:#052e16; font-weight:700; font-size:0.72rem;">★ Hoy toca</span>'
                : '<span style="font-size:0.72rem; visibility:hidden;">★</span>'
              }
              <button type="button" data-dia-tab="${esc(d.dia)}" class="${esActivo ? '' : 'secondary'}">
                ${esc(d.dia)}
              </button>
            </div>
          `;
        }).join('')}
      </div>

      <h3 style="margin-top:0;">
        ${esc(grupoActual.dia)} — Fuerza
        ${grupoActual.dia === diaHoyToca ? '<span class="badge" style="margin-left:8px;">Hoy toca</span>' : ''}
      </h3>

      <!-- LISTA DE EJERCICIOS DEL DÍA -->
      <div style="display:flex; flex-direction:column; gap:12px;">
        ${grupoActual.items.map(item => {
          const claveEj = (item.ejercicio || '').trim().toLowerCase();
          const videoUrl = mapaVideos[claveEj] || null;
          const ult = ultimasCargas[claveEj];
          return `
            <div class="card" style="margin:0; border:1px solid rgba(148,163,184,0.25);">
              <div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px;">
                <div>
                  <strong style="font-size:1.05rem;">${esc(item.ejercicio)}</strong>
                  <div style="margin-top:4px; opacity:0.85; font-size:0.9rem;">
                    ${item.series ? `<span class="badge">${esc(item.series)} series</span>` : ''}
                    ${item.objetivo ? `<span class="badge">${esc(item.objetivo)}</span>` : ''}
                    ${item.intensidad ? `<span class="badge">${esc(item.intensidad)}</span>` : ''}
                  </div>
                  ${item.notas ? `<p style="margin:6px 0 0 0; font-size:0.85rem; opacity:0.8;">Nota: ${esc(item.notas)}</p>` : ''}
                </div>
                ${videoUrl
                  ? `<a href="${esc(videoUrl)}" target="_blank" rel="noopener noreferrer" class="badge" style="text-decoration:none; white-space:nowrap;">▶ Ver video</a>`
                  : ''
                }
              </div>

              ${ult
                ? `<small style="display:block; margin-top:8px; opacity:0.75;">Última carga: <strong>${esc(ult.peso_kg)} kg × ${esc(ult.reps)} reps</strong> (1RM est.: ${esc(ult.rm_estimado)} kg)</small>`
                : `<small style="display:block; margin-top:8px; opacity:0.6;">Sin cargas previas registradas</small>`
              }

              <form class="row form-carga-ej" data-rutina-id="${esc(item.id)}" data-ejercicio="${esc(item.ejercicio)}" style="margin-top:10px; gap:8px; align-items:center;">
                <input type="number" step="0.5" min="0" name="peso" placeholder="Peso (kg)" value="${ult ? esc(ult.peso_kg) : ''}" required style="width:110px;" />
                <input type="number" step="1" min="1" name="reps" placeholder="Reps" value="${ult ? esc(ult.reps) : ''}" required style="width:90px;" />
                <small class="rm-preview" style="min-width:95px; opacity:0.85;"></small>
                <button type="submit">Guardar serie</button>
              </form>
            </div>
          `;
        }).join('')}
      </div>

      <!-- CIERRE DE SESIÓN -->
      <div class="card" style="margin-top:18px; border:1px solid #38bdf8;">
        <h4 style="margin-top:0;">Finalizar ${esc(grupoActual.dia)}</h4>
        <form id="form-cerrar-sesion" class="row" style="gap:10px; align-items:center; flex-wrap:wrap;">
          <label for="sesion-rpe">Esfuerzo (RPE 1-10):</label>
          <select id="sesion-rpe" required style="width:90px;">
            <option value="6">6 - Moderado</option>
            <option value="7">7 - Firme</option>
            <option value="8" selected>8 - Exigente</option>
            <option value="9">9 - Muy duro</option>
            <option value="10">10 - Al límite</option>
            <option value="5">5 - Liviano</option>
            <option value="4">4 - Suave</option>
            <option value="3">3 - Muy suave</option>
          </select>
          <input id="sesion-notas" type="text" maxlength="200" placeholder="¿Cómo te sentiste hoy? (opcional)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion">✓ Completar ${esc(grupoActual.dia)}</button>
        </form>
      </div>
    `;

    // Cambiar de pestaña de día
    document.querySelectorAll('[data-dia-tab]').forEach(btn => {
      btn.onclick = () => {
        diaActivo = btn.dataset.diaTab;
        renderVista();
      };
    });

    // Cálculo en vivo de 1RM y guardado por ejercicio
    document.querySelectorAll('.form-carga-ej').forEach(form => {
      const inPeso = form.querySelector('[name="peso"]');
      const inReps = form.querySelector('[name="reps"]');
      const preview = form.querySelector('.rm-preview');

      const actualizarPreview = () => {
        const rm = calcular1RM(inPeso.value, inReps.value);
        preview.textContent = rm > 0 ? `1RM est.: ${rm} kg` : '';
      };
      inPeso.oninput = actualizarPreview;
      inReps.oninput = actualizarPreview;
      actualizarPreview();

      form.onsubmit = async (e) => {
        e.preventDefault();
        const peso_kg = Number(inPeso.value);
        const reps = Number(inReps.value);
        const rm_estimado = calcular1RM(peso_kg, reps);
        const ejercicio = form.dataset.ejercicio;
        const btn = form.querySelector('button[type="submit"]');

        btn.disabled = true;
        const { error } = await supabase.from('registro_fuerza').insert({
          alumno_id: perfilAlumno.id,
          rutina_id: form.dataset.rutinaId,
          dia: grupoActual.dia,
          ejercicio,
          peso_kg,
          reps,
          rm_estimado
        });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar serie: ${error.message}`, true);

        ultimasCargas[ejercicio.trim().toLowerCase()] = { peso_kg, reps, rm_estimado };
        feedback(`Guardado: ${ejercicio} — ${peso_kg} kg × ${reps} (1RM est.: ${rm_estimado} kg).`);
        renderVista();
      };
    });

    // Finalizar entrenamiento del día y avanzar "Hoy toca"
    document.getElementById('form-cerrar-sesion').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-cerrar-sesion');
      const rpe = Number(document.getElementById('sesion-rpe').value);
      const notas = document.getElementById('sesion-notas').value.trim() || null;

      btn.disabled = true;
      const { error } = await supabase.from('registro_sesiones').insert({
        alumno_id: perfilAlumno.id,
        modulo: 'fuerza',
        dia: grupoActual.dia,
        dia_num: grupoActual.dia_num,
        rpe,
        notas
      });
      btn.disabled = false;

      if (error) return feedback(`Error al completar sesión: ${error.message}`, true);

      feedback(`¡${grupoActual.dia} completado! Ya actualizamos cuál día toca la próxima.`);
      diaActivo = null; // Para que se posicione automáticamente en el nuevo "Hoy toca"
      await cargarDatos();
    };
  }

  await cargarDatos();
}
