import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

export async function renderAlumnoPanelV2(container, perfilAlumno, perfilConfig, onLogout) {
  let moduloActivo = 'fuerza'; // 'fuerza' | 'hibrido'
  let vista = 'dias'; // 'dias' | 'ejercicios' | 'entrenando' | 'topset' | 'celebracion'

  let rutinas = [];
  let registrosHistorial = {}; // ejercicio_id -> { peso_kg, repeticiones }
  let ejerciciosCompletadosHoy = new Set(); // String(rutina.id)
  let seriesCompletadas = {}; // String(rutina.id) -> [bool, ...]

  let diaSeleccionadoNum = null;
  let ejercicioActivoId = null;
  let ultimaCelebracion = null;

  // Timers controlados (nunca se pisan)
  let intervaloDescanso = null;
  let tiempoRestante = 0;
  let timeoutCelebracion = null;

  function limpiarTimers() {
    if (intervaloDescanso) {
      clearInterval(intervaloDescanso);
      intervaloDescanso = null;
    }
    tiempoRestante = 0;
    if (timeoutCelebracion) {
      clearTimeout(timeoutCelebracion);
      timeoutCelebracion = null;
    }
  }

  container.innerHTML = `
   <style>
      .duo-wrap {
        font-family: 'Nunito', system-ui, -apple-system, sans-serif;
        max-width: 540px;
        min-height: 100dvh;
        margin: 0 auto;
        padding: 12px 12px 76px 12px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
      }
      #v2-contenido {
        flex: 1;
        display: flex;
        flex-direction: column;
      }
      .duo-card {
        background: #131f24;
        border: 2px solid #273b45;
        border-radius: 20px;
        padding: 18px;
        margin-bottom: 12px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.35);
      }
      /* La tarjeta principal de cada paso estira para aprovechar toda la pantalla */
      #v2-contenido > .duo-card {
        flex: 1;
        display: flex;
        flex-direction: column;
        margin-bottom: 0;
      }
      .duo-btn {
        background: #58cc02;
        color: #ffffff;
        border: none;
        border-bottom: 4px solid #46a302;
        border-radius: 14px;
        padding: 14px 16px;
        font-family: inherit;
        font-weight: 800;
        font-size: 1rem;
        cursor: pointer;
        transition: transform 0.1s, border-bottom-width 0.1s;
      }
      .duo-btn:active {
        transform: translateY(2px);
        border-bottom-width: 2px;
      }
      .duo-btn.secondary {
        background: #1cb0f6;
        border-bottom-color: #1488c9;
      }
      .duo-btn.ghost {
        background: #1e293b;
        border-bottom-color: #0f172a;
        color: #cbd5e1;
      }

      /* Carrusel horizontal de días (Tarjeta 1 — formato vertical alto) */
      .carrusel-dias {
        flex: 1;
        display: flex;
        align-items: stretch;
        gap: 12px;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        padding: 6px 2px 10px 2px;
        scrollbar-width: none;
      }
      .carrusel-dias::-webkit-scrollbar { display: none; }
      .dia-card {
        scroll-snap-align: center;
        flex: 0 0 84%;
        min-height: 52dvh;
        background: linear-gradient(180deg, #1e293b 0%, #131f24 100%);
        border: 2px solid #334155;
        border-bottom: 5px solid #0f172a;
        border-radius: 22px;
        padding: 28px 20px;
        text-align: center;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: center;
      }
      .dia-card:active {
        transform: translateY(2px);
      }

      /* Lista de ejercicios (Tarjeta 2) */
      .ej-opcion {
        width: 100%;
        text-align: left;
        background: #1e293b;
        border: 2px solid #334155;
        border-bottom: 4px solid #0f172a;
        border-radius: 16px;
        padding: 16px;
        margin-bottom: 12px;
        color: #f8fafc;
        cursor: pointer;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .ej-opcion.hecho {
        border-color: #58cc02;
        background: rgba(88, 204, 2, 0.1);
      }

      /* Barra de series (Tarjeta 3) */
      .barra-series {
        display: flex;
        gap: 8px;
        margin: 18px 0;
      }
      .bloque-serie {
        flex: 1;
        height: 60px;
        border-radius: 14px;
        background: #1e293b;
        border: 2px solid #334155;
        border-bottom: 4px solid #0f172a;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 900;
        font-size: 1.15rem;
        color: #f8fafc;
        cursor: pointer;
        user-select: none;
      }
      .bloque-serie.hecho {
        background: #58cc02;
        border-color: #46a302;
        color: #fff;
      }

      /* Empuja el botón principal hacia abajo para tocarlo cómodo con el pulgar */
      #btn-ir-topset,
      #btn-fin-dia {
        margin-top: auto;
      }

      /* Cronómetro integrado adentro de Tarjeta 3 */
      .caja-descanso {
        background: #0f172a;
        border: 2px solid #1cb0f6;
        border-radius: 16px;
        padding: 14px 16px;
        margin-bottom: 14px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }

      /* Barra de progreso */
      .progreso-wrap {
        background: #1e293b;
        border-radius: 999px;
        height: 14px;
        overflow: hidden;
        border: 2px solid #273b45;
        margin: 8px 0 14px 0;
      }
      .progreso-fill {
        height: 100%;
        background: linear-gradient(90deg, #58cc02, #89e219);
        transition: width 0.3s ease;
      }

      /* Inputs grandes (Tarjeta 4) */
      .duo-input {
        width: 100%;
        background: #0f172a;
        color: #ffffff;
        border: 2px solid #334155;
        border-radius: 14px;
        padding: 16px;
        font-size: 1.35rem;
        font-weight: 800;
        text-align: center;
      }
      .duo-input:focus {
        outline: none;
        border-color: #58cc02;
      }
    </style>
    <div class="duo-wrap">
      <div class="duo-card row" style="justify-content:space-between; align-items:center; padding:12px 16px;">
        <div>
          <strong style="font-size:1.1rem; color:#f8fafc;">🔥 entrena.deb</strong>
          <div style="font-size:0.8rem; color:#ffc800; font-weight:800;">Hola, ${esc(perfilAlumno.nombre)}</div>
        </div>
        <button class="duo-btn ghost" id="btn-salir" style="padding:8px 12px; font-size:0.85rem;">Salir</button>
      </div>

      <div id="v2-contenido"></div>
    </div>
  `;

  document.getElementById('btn-salir').onclick = () => {
    limpiarTimers();
    onLogout();
  };

  await Promise.all([cargarRutinas(), cargarHistorial()]);
  render();

  async function cargarRutinas() {
    const { data } = await supabase
      .from('rutinas_asignadas')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true });

    rutinas = data || [];
  }

  async function cargarHistorial() {
    const { data } = await supabase
      .from('registro_fuerza')
      .select('rutina_id, ejercicio, peso_kg, reps, rm_estimado, creado_en')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    registrosHistorial = {};
    (data || []).forEach(reg => {
      const dato = { peso_kg: reg.peso_kg, repeticiones: reg.reps };
      if (reg.rutina_id && !registrosHistorial[reg.rutina_id]) {
        registrosHistorial[reg.rutina_id] = dato;
      }
      const claveNombre = (reg.ejercicio || '').toLowerCase();
      if (claveNombre && !registrosHistorial[claveNombre]) {
        registrosHistorial[claveNombre] = dato;
      }
    });
  }

  function obtenerDiasDelModulo() {
    const map = {};
    rutinas
      .filter(r => r.modulo === moduloActivo)
      .forEach(r => {
        if (!map[r.dia_num]) {
          map[r.dia_num] = {
            num: r.dia_num,
            label: r.dia || `Día ${r.dia_num}`,
            ejercicios: []
          };
        }
        map[r.dia_num].ejercicios.push(r);
      });
    return Object.values(map);
  }

  function render() {
    const root = document.getElementById('v2-contenido');
    if (!root) return;

    if (vista === 'dias') renderTarjeta1Dias(root);
    else if (vista === 'ejercicios') renderTarjeta2Ejercicios(root);
    else if (vista === 'entrenando') renderTarjeta3Entrenando(root);
    else if (vista === 'topset') renderTarjeta4TopSet(root);
    else if (vista === 'celebracion') renderTarjeta4Continuacion(root);
  }

// TARJETA 1: CARRUSEL DE DÍAS
  function renderTarjeta1Dias(root) {
    limpiarTimers();
    const TITULOS_FANTASIA = [
      '🔥 Misión: Activar Motores',
      '⚡ Modo Imparable',
      '💥 Pura Potencia',
      '🚀 Nivel Jefe',
      '🏆 Cierre a Todo Ritmo',
      '🦾 Sin Excusas'
    ];
    const dias = obtenerDiasDelModulo();

    root.innerHTML = `
      <div class="row" style="gap:8px; margin-bottom:14px;">
        <button class="duo-btn ${moduloActivo === 'fuerza' ? '' : 'ghost'}" data-mod="fuerza" style="flex:1;">🏋️ Fuerza</button>
        <button class="duo-btn ${moduloActivo === 'hibrido' ? 'secondary' : 'ghost'}" data-mod="hibrido" style="flex:1;">⚡ Híbrido</button>
      </div>

      <div class="duo-card">
        <h3 style="margin:0 0 2px 0; color:#f8fafc; font-family:'Fredoka', sans-serif; font-size:1.35rem;">Tu semana de entrenamiento</h3>
        <p style="margin:0 0 14px 0; color:#94a3b8; font-size:0.9rem;">Deslizá y elegí qué misión vas a completar hoy:</p>

        ${dias.length === 0 ? `<p style="color:#94a3b8;">No tenés rutinas cargadas en ${moduloActivo}.</p>` : `
          <div class="carrusel-dias">
            ${dias.map((d, idx) => {
              const hechos = d.ejercicios.filter(e => ejerciciosCompletadosHoy.has(String(e.id))).length;
              const tituloFantasia = TITULOS_FANTASIA[idx % TITULOS_FANTASIA.length];
              const previewEj = d.ejercicios.slice(0, 4);
              const restantes = d.ejercicios.length - previewEj.length;

              return `
                <div class="dia-card" data-elegir-dia="${d.num}">
                  <div style="width:100%;">
                    <span style="display:inline-block; background:#0f172a; border:2px solid #334155; color:#1cb0f6; padding:4px 12px; border-radius:999px; font-size:0.8rem; font-weight:900; text-transform:uppercase; letter-spacing:0.5px;">
                      ${esc(d.label)} · ${d.ejercicios.length} ejercicios
                    </span>
                    <div style="font-family:'Fredoka', sans-serif; font-size:1.45rem; font-weight:700; color:#f8fafc; margin-top:10px; line-height:1.2;">
                      ${tituloFantasia}
                    </div>
                  </div>

                  <div style="width:100%; display:flex; flex-direction:column; gap:8px; margin:18px 0;">
                    ${previewEj.map(ej => `
                      <div style="background:#0f172a; border:2px solid #273b45; border-radius:12px; padding:10px 12px; font-size:0.9rem; font-weight:800; color:#e2e8f0; text-align:left; display:flex; align-items:center; gap:8px;">
                        <span style="color:#58cc02;">●</span>
                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(ej.ejercicio)}</span>
                      </div>
                    `).join('')}
                    ${restantes > 0 ? `<div style="font-size:0.82rem; color:#94a3b8; font-weight:800;">+ ${restantes} ejercicio${restantes > 1 ? 's' : ''} más</div>` : ''}
                  </div>

                  <div style="width:100%;">
                    ${hechos > 0 ? `<div style="color:#58cc02; font-size:0.85rem; font-weight:800; margin-bottom:8px;">✅ ${hechos}/${d.ejercicios.length} completados hoy</div>` : ''}
                    <span class="duo-btn" style="display:block; width:100%; box-sizing:border-box; font-family:'Fredoka', sans-serif; font-size:1.05rem;">
                      ¡Vamos a entrenar! →
                    </span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    root.querySelectorAll('[data-mod]').forEach(btn => {
      btn.onclick = () => {
        moduloActivo = btn.dataset.mod;
        render();
      };
    });

    root.querySelectorAll('[data-elegir-dia]').forEach(card => {
      card.onclick = () => {
        diaSeleccionadoNum = Number(card.dataset.elegirDia);
        vista = 'ejercicios';
        render();
      };
    });
  }
  // TARJETA 2: ELEGIR EJERCICIO DEL DÍA
  function renderTarjeta2Ejercicios(root) {
    limpiarTimers();
    const items = rutinas.filter(r => r.modulo === moduloActivo && r.dia_num === diaSeleccionadoNum);
    const nombreDia = items[0]?.dia || `Día ${diaSeleccionadoNum}`;
    const hechosCount = items.filter(i => ejerciciosCompletadosHoy.has(String(i.id))).length;
    const pct = items.length ? Math.round((hechosCount / items.length) * 100) : 0;

    root.innerHTML = `
      <div class="duo-card">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:10px;">
          <button class="duo-btn ghost" id="btn-volver-dias" style="padding:8px 12px; font-size:0.85rem;">← Días</button>
          <strong style="color:#58cc02; font-size:0.95rem;">${esc(nombreDia)}</strong>
        </div>

        <div class="row" style="justify-content:space-between; font-size:0.85rem; font-weight:800; color:#cbd5e1;">
          <span>${hechosCount} de ${items.length} completados</span>
          <span style="color:#58cc02;">${pct}%</span>
        </div>
        <div class="progreso-wrap">
          <div class="progreso-fill" style="width:${pct}%;"></div>
        </div>

        <h3 style="margin:6px 0 12px 0; color:#f8fafc;">
          ${hechosCount === 0 ? 'Elegí tu primer ejercicio' : 'Elegí tu siguiente ejercicio'}
        </h3>

        ${items.map(item => {
          const hecho = ejerciciosCompletadosHoy.has(String(item.id));
          return `
            <button class="ej-opcion ${hecho ? 'hecho' : ''}" data-elegir-ej="${esc(item.id)}">
              <div>
                <div style="font-weight:800; font-size:1rem;">${hecho ? '✅ ' : ''}${esc(item.ejercicio)}</div>
                <div style="font-size:0.82rem; color:#94a3b8; margin-top:2px;">
                  ${esc(item.series || 4)} series ${item.objetivo ? `· ${esc(item.objetivo)} reps` : ''}
                </div>
              </div>
              <span style="font-weight:900; color:${hecho ? '#58cc02' : '#1cb0f6'};">${hecho ? 'Editar' : 'Ir →'}</span>
            </button>
          `;
        }).join('')}

        <div style="margin-top:16px; padding-top:14px; border-top:1px solid #273b45;">
          <button id="btn-fin-dia" class="duo-btn secondary" style="width:100%;">🏆 Finalizar sesión del día</button>
        </div>
      </div>
    `;

    document.getElementById('btn-volver-dias').onclick = () => {
      vista = 'dias';
      render();
    };

    root.querySelectorAll('[data-elegir-ej]').forEach(btn => {
      btn.onclick = () => {
        ejercicioActivoId = btn.dataset.elegirEj;
        vista = 'entrenando';
        render();
      };
    });

    document.getElementById('btn-fin-dia').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Guardando sesión...';

      await supabase.from('sesiones_entrenamiento').insert({
        alumno_id: perfilAlumno.id,
        modulo: moduloActivo,
        dia: nombreDia
      });

      ultimaCelebracion = {
        titulo: '¡Sesión completada! 🏆',
        detalle: `Terminaste ${nombreDia} (${hechosCount} ejercicios registrados)`,
        xp: 50 + (hechosCount * 10),
        destino: 'dias'
      };
      vista = 'celebracion';
      render();
    };
  }

  // TARJETA 3: EJERCICIO ACTIVO + SERIES + CRONÓMETRO INTEGRADO
  function renderTarjeta3Entrenando(root) {
    const item = rutinas.find(r => String(r.id) === String(ejercicioActivoId));
    if (!item) {
      vista = 'ejercicios';
      render();
      return;
    }

    const key = String(item.id);
    const seriesMeta = parseInt(item.series, 10) || 4;
    if (!seriesCompletadas[key]) {
      seriesCompletadas[key] = Array(seriesMeta).fill(false);
    }
    const estado = seriesCompletadas[key];
    const ultimaCarga = registrosHistorial[item.ejercicio_id];
    const textoPasado = ultimaCarga
      ? `${ultimaCarga.repeticiones} reps × ${ultimaCarga.peso_kg} kg`
      : 'Primera vez — Elegí un peso cómodo';

    root.innerHTML = `
      <div class="duo-card">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:12px;">
          <button class="duo-btn ghost" id="btn-volver-ej" style="padding:8px 12px; font-size:0.85rem;">← Ejercicios</button>
          <span style="background:#1e293b; padding:5px 10px; border-radius:8px; font-size:0.82rem; font-weight:800; color:#cbd5e1;">
            ${seriesMeta} series ${item.objetivo ? `× ${esc(item.objetivo)}` : ''}
          </span>
        </div>

        <h2 style="margin:0 0 6px 0; color:#f8fafc;">${esc(item.ejercicio)}</h2>
        <div style="color:#1cb0f6; font-weight:800; font-size:0.9rem; margin-bottom:12px;">
          Top Set pasado: ${esc(textoPasado)}
        </div>

        <div id="zona-descanso"></div>

        <div style="font-size:0.82rem; color:#94a3b8; font-weight:700;">Tocá cada bloque al terminar la serie:</div>
        <div class="barra-series">
          ${estado.map((hecho, idx) => `
            <div class="bloque-serie ${hecho ? 'hecho' : ''}" data-serie-idx="${idx}">
              ${hecho ? '✓' : idx + 1}
            </div>
          `).join('')}
        </div>

        <button id="btn-ir-topset" class="duo-btn" style="width:100%; margin-top:6px;">
          ✓ Terminé — Cargar Top Set
        </button>
      </div>
    `;

    pintarZonaDescanso();

    document.getElementById('btn-volver-ej').onclick = () => {
      limpiarTimers();
      vista = 'ejercicios';
      render();
    };

    root.querySelectorAll('[data-serie-idx]').forEach(bloque => {
      bloque.onclick = () => {
        const idx = Number(bloque.dataset.serieIdx);
        estado[idx] = !estado[idx];

        if (navigator.vibrate) navigator.vibrate(25);

        if (estado[idx]) {
          iniciarDescanso(60);
        }

        // Si marcó todas las series, igual deja ver el descanso o tocar el botón
        renderTarjeta3Entrenando(root);
      };
    });

    document.getElementById('btn-ir-topset').onclick = () => {
      limpiarTimers();
      vista = 'topset';
      render();
    };
  }

  function iniciarDescanso(segundos) {
    if (intervaloDescanso) clearInterval(intervaloDescanso);
    tiempoRestante = segundos;
    pintarZonaDescanso();

    intervaloDescanso = setInterval(() => {
      if (tiempoRestante > 1) {
        tiempoRestante--;
        pintarZonaDescanso();
      } else {
        clearInterval(intervaloDescanso);
        intervaloDescanso = null;
        tiempoRestante = 0;
        if (navigator.vibrate) navigator.vibrate([80, 40, 80]);
        pintarZonaDescanso();
      }
    }, 1000);
  }

  function pintarZonaDescanso() {
    const zona = document.getElementById('zona-descanso');
    if (!zona) return;

    if (tiempoRestante <= 0) {
      zona.innerHTML = '';
      return;
    }

    zona.innerHTML = `
      <div class="caja-descanso">
        <div>
          <div style="font-size:0.75rem; color:#94a3b8; font-weight:800;">DESCANSANDO</div>
          <div style="font-size:1.4rem; font-weight:900; color:#1cb0f6;">⏱️ ${tiempoRestante}s</div>
        </div>
        <button id="btn-saltear-descanso" class="duo-btn ghost" style="padding:8px 12px; font-size:0.82rem;">Saltear</button>
      </div>
    `;

    const btnSaltear = document.getElementById('btn-saltear-descanso');
    if (btnSaltear) {
      btnSaltear.onclick = () => {
        if (intervaloDescanso) clearInterval(intervaloDescanso);
        intervaloDescanso = null;
        tiempoRestante = 0;
        pintarZonaDescanso();
      };
    }
  }

  // TARJETA 4: CARGAR TOP SET (SOLO KG Y REPS)
  function renderTarjeta4TopSet(root) {
    const item = rutinas.find(r => String(r.id) === String(ejercicioActivoId));
    if (!item) {
      vista = 'ejercicios';
      render();
      return;
    }

    const ultimaCarga = registrosHistorial[item.ejercicio_id];

    root.innerHTML = `
      <div class="duo-card" style="text-align:center;">
        <div style="font-size:2rem; margin-bottom:4px;">💪</div>
        <h2 style="margin:0 0 6px 0; color:#58cc02;">¡Muy bien, terminaste!</h2>
        <p style="margin:0 0 18px 0; color:#cbd5e1; font-weight:700;">
          ¿Cuál fue tu Top Set en <strong>${esc(item.ejercicio)}</strong>?
        </p>

        <form id="form-topset-v2">
          <div class="row" style="gap:12px; margin-bottom:16px;">
            <div style="flex:1;">
              <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">KG</label>
              <input id="inp-kg" class="duo-input" type="number" step="0.5" min="0" required placeholder="0" value="${ultimaCarga ? ultimaCarga.peso_kg : ''}" />
            </div>
            <div style="flex:1;">
              <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">REPS</label>
              <input id="inp-reps" class="duo-input" type="number" min="1" required placeholder="0" value="${ultimaCarga ? ultimaCarga.repeticiones : ''}" />
            </div>
          </div>

          <button type="submit" id="btn-guardar-ts" class="duo-btn" style="width:100%; font-size:1.05rem;">Guardar Top Set</button>
          <button type="button" id="btn-cancelar-ts" class="duo-btn ghost" style="width:100%; margin-top:8px;">Volver al ejercicio</button>
        </form>
      </div>
    `;

    document.getElementById('btn-cancelar-ts').onclick = () => {
      vista = 'entrenando';
      render();
    };

    document.getElementById('form-topset-v2').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-guardar-ts');
      const peso = Number(document.getElementById('inp-kg').value);
      const reps = Number(document.getElementById('inp-reps').value);

      btn.disabled = true;
      btn.textContent = 'Guardando...';

      const { error } = await supabase.from('registros_series').insert({
        alumno_id: perfilAlumno.id,
        ejercicio_id: item.ejercicio_id,
        rutina_asignada_id: item.id,
        peso_kg: peso,
        repeticiones: reps,
        serie_nro: 1,
        modulo: moduloActivo
      });

      if (error) {
        alert('Error al guardar: ' + error.message);
        btn.disabled = false;
        btn.textContent = 'Guardar Top Set';
        return;
      }

      registrosHistorial[item.ejercicio_id] = { peso_kg: peso, repeticiones: reps };
      ejerciciosCompletadosHoy.add(String(item.id));
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);

      ultimaCelebracion = {
        titulo: `${item.ejercicio}`,
        detalle: `Tu Top Set fue ${reps} reps con ${peso} kg`,
        xp: 10,
        destino: 'ejercicios'
      };
      vista = 'celebracion';
      render();
    };
  }

  // TARJETA 4 (CONTINUACIÓN): CELEBRACIÓN Y VUELTA AUTOMÁTICA
  function renderTarjeta4Continuacion(root) {
    limpiarTimers();
    const c = ultimaCelebracion || { titulo: '¡Listo!', detalle: '', xp: 10, destino: 'ejercicios' };

    root.innerHTML = `
      <div class="duo-card" id="card-celebracion" style="text-align:center; border-color:#58cc02; cursor:pointer; padding:28px 18px;">
        <div style="font-size:3rem; margin-bottom:8px;">🎉</div>
        <h2 style="margin:0 0 8px 0; color:#f8fafc;">${esc(c.titulo)}</h2>
        <p style="margin:0 0 16px 0; color:#bbf7d0; font-size:1.1rem; font-weight:800;">${esc(c.detalle)}</p>
        <div style="display:inline-block; background:#1e293b; border:2px solid #ffc800; color:#ffc800; padding:8px 18px; border-radius:12px; font-weight:900; font-size:1.1rem;">
          +${c.xp} XP
        </div>
        <p style="margin:18px 0 0 0; color:#94a3b8; font-size:0.85rem;">
          Volviendo en 4 segundos... (tocá para seguir ya)
        </p>
      </div>
    `;

    const irSiguiente = () => {
      limpiarTimers();
      vista = c.destino;
      render();
    };

    document.getElementById('card-celebracion').onclick = irSiguiente;
    timeoutCelebracion = setTimeout(irSiguiente, 4000);
  }
}
