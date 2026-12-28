import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&',
  '<': '&lt;',
  '>': '&gt;',
  '"': '"',
  "'": '&#39;'
}[c]));

export async function renderAlumnoPanelV2(container, perfilAlumno, perfilConfig, onLogout) {
  let moduloActivo = 'fuerza'; // 'fuerza' | 'hibrido'
  let rutinas = [];
  let registrosHistorial = {}; // mapeo ejercicio_id -> ultima carga
  let diaSeleccionadoNum = 1;
  
  // Estado interactivo de series
  let seriesCompletadas = {}; // id_ejercicio -> [true, false, ...]
  let ejercicioTopSetActivo = null; // id_ejercicio en modo carga
  let cronometroResto = null;
  let tiempoRestante = 0;
  
  // Estado celebración
  let celebracionVisible = false;
  let datosCelebracion = null;

  container.innerHTML = `
    <style>
      /* Estilos específicos para la experiencia v2 (Duolingo Style) */
      .duo-card {
        background: #131f24;
        border: 2px solid #273b45;
        border-radius: 16px;
        padding: 16px;
        margin-bottom: 12px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.3);
      }
      
      .duo-btn {
        background: #58cc02;
        color: #ffffff;
        border: none;
        border-bottom: 4px solid #46a302;
        border-radius: 12px;
        padding: 12px 16px;
        font-weight: 800;
        cursor: pointer;
        transition: transform 0.1s, border-bottom 0.1s;
      }
      .duo-btn:active {
        transform: translateY(2px);
        border-bottom-width: 2px;
      }
      .duo-btn.secondary {
        background: #1cb0f6;
        border-bottom: 3px solid #1488c9;
      }
      
      /* Carrusel horizontal de días */
      .carrusel-dias {
        display: flex;
        gap: 10px;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        padding-bottom: 8px;
        scrollbar-width: none;
      }
      .carrusel-dias::-webkit-scrollbar { display: none; }
      .dia-card {
        scroll-snap-align: center;
        flex: 0 0 78%;
        background: #1e293b;
        border: 2px solid #334155;
        border-radius: 14px;
        padding: 14px;
        text-align: center;
        cursor: pointer;
        transition: all 0.2s;
      }
      .dia-card.activo {
        border-color: #58cc02;
        background: #1c2b33;
      }
      .dia-card.completado {
        border-color: rgba(34,197,94,0.4);
      }

      /* Barra de series interactiva */
      .barra-series {
        display: flex;
        gap: 8px;
        margin: 12px 0;
      }
      .bloque-serie {
        flex: 1;
        height: 44px;
        border-radius: 10px;
        background: #1e293b;
        border: 2px solid #334155;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 800;
        font-size: 0.9rem;
        cursor: pointer;
        transition: all 0.2s;
        user-select: none;
      }
      .bloque-serie.hecho {
        background: #58cc02;
        border-color: #46a302;
        color: #fff;
      }

      /* Banner de celebración */
      .banner-celebracion {
        position: fixed;
        bottom: 20px;
        left: 5%;
        width: 90%;
        background: #166534;
        border: 2px solid #22c55e;
        color: #fff;
        padding: 16px;
        border-radius: 14px;
        z-index: 100;
        box-shadow: 0 10px 25px rgba(0,0,0,0.5);
        animation: slideUp 0.3s ease-out;
      }
      @keyframes slideUp {
        from { transform: translateY(100px); opacity: 0; }
        to { transform: translateY(0); opacity: 1; }
      }
    </style>

    <div class="duo-card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0; color:#f8fafc;">🔥 entrena.deb v2</h2>
        <span style="color:#22c55e; font-weight:800;">🔥 4 Semanas en Racha</span>
      </div>
      <button class="duo-btn secondary" id="btn-salir">Salir</button>
    </div>

    <!-- Módulo selector -->
    <div class="row" style="gap:8px; margin-bottom:12px;">
      <button class="duo-btn ${moduloActivo === 'fuerza' ? '' : 'secondary'}" data-mod="fuerza">Fuerza</button>
      <button class="duo-btn ${moduloActivo === 'hibrido' ? '' : 'secondary'}" data-mod="hibrido">Híbrido</button>
    </div>

    <!-- TARJETA 1: CARRUSEL DE DÍAS -->
    <div class="carrusel-dias" id="contenedor-dias">
      <!-- Se llena dinámicamente -->
    </div>

    <!-- LISTA DE EJERCICIOS DEL DÍA -->
    <div id="contenedor-ejercicios" style="margin-top:16px;"></div>

    <!-- BANNER DE CELEBRACIÓN (Tarjeta 5 compacta) -->
    <div id="banner-celebracion" class="banner-celebracion" style="display:none;"></div>
  `;

  document.getElementById('btn-salir').onclick = onLogout;

  // Cargar datos
  await Promise.all([cargarRutinas(), cargarHistorial()]);
  renderInterfaz();

  async function cargarRutinas() {
    const { data } = await supabase
      .from('rutinas_asignadas')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true });

    rutinas = data || [];
    if (rutinas.length > 0 && !rutinas.some(r => r.dia_num === diaSeleccionadoNum)) {
      diaSeleccionadoNum = rutinas[0].dia_num;
    }
  }

  async function cargarHistorial() {
    const { data } = await supabase
      .from('registros_series')
      .select('ejercicio_id, peso_kg, repeticiones')
      .eq('alumno_id', perfilAlumno.id)
      .order('created_at', { ascending: false });

    // Armar mapa de última carga por ejercicio
    (data || []).forEach(reg => {
      if (!registrosHistorial[reg.ejercicio_id]) {
        registrosHistorial[reg.ejercicio_id] = reg;
      }
    });
  }

  function renderInterfaz() {
    renderCarruselDias();
    renderEjercicios();
    enlazarEventos();
  }

  function renderCarruselDias() {
    const contenedor = document.getElementById('contenedor-dias');
    const diasAgrupadosMap = {};
    
    rutinas
      .filter(r => r.modulo === moduloActivo)
      .forEach(r => {
        if (!diasAgrupadosMap[r.dia_num]) {
          diasAgrupadosMap[r.dia_num] = {
            num: r.dia_num,
            label: r.dia || `Día ${r.dia_num}`,
            ejercicios: []
          };
        }
        diasAgrupadosMap[r.dia_num].ejercicios.push(r.id);
      });

    const listaDias = Object.values(diasAgrupadosMap);
    if (listaDias.length === 0) {
      contenedor.innerHTML = `<p style="color:#94a3b8;">No tenés rutinas cargadas en el módulo de ${moduloActivo}.</p>`;
      return;
    }

    if (!diasAgrupadosMap[diaSeleccionadoNum] && listaDias.length > 0) {
      diaSeleccionadoNum = listaDias[0].num;
    }

    contenedor.innerHTML = listaDias.map(d => {
      const esActivo = d.num === diaSeleccionadoNum;
      return `
        <div class="dia-card ${esActivo ? 'activo' : ''}" data-dia-num="${d.num}">
          <strong style="font-size:1.1rem; color:#f8fafc;">${esc(d.label)}</strong>
          <div style="font-size:0.8rem; color:#94a3b8; margin-top:4px;">
            ${d.ejercicios.length} ejercicios
          </div>
        </div>
      `;
    }).join('');
  }

  function renderEjercicios() {
    const contenedor = document.getElementById('contenedor-ejercicios');
    const itemsDia = rutinas.filter(r => r.modulo === moduloActivo && r.dia_num === diaSeleccionadoNum);

    if (itemsDia.length === 0) {
      contenedor.innerHTML = `<p style="color:#94a3b8;">Elegí un día para ver tus bloques.</p>`;
      return;
    }

    contenedor.innerHTML = itemsDia.map(item => {
      const seriesMeta = parseInt(item.series) || 4;
      const ultimaCarga = registrosHistorial[item.ejercicio_id];
      const referenciaTexto = ultimaCarga 
        ? `${ultimaCarga.repeticiones} reps × ${ultimaCarga.peso_kg} kg` 
        : 'Primera vez — Elegí un peso seguro';

      // Estado series
      if (!seriesCompletadas[item.id]) {
        seriesCompletadas[item.id] = Array(seriesMeta).fill(false);
      }
      const estadoSeries = seriesCompletadas[item.id];
      const esTopSetActivo = ejercicioTopSetActivo === item.id;

      return `
        <div class="duo-card">
          <div class="row" style="justify-content:space-between; align-items:start;">
            <div>
              <h3 style="margin:0; color:#f8fafc;">${esc(item.ejercicio)}</h3>
              <span style="font-size:0.85rem; color:#1cb0f6; font-weight:700;">Última vez: ${esc(referenciaTexto)}</span>
            </div>
            ${item.objetivo ? `<span style="background:#1e293b; padding:4px 8px; border-radius:6px; font-size:0.8rem;">${esc(item.objetivo)}</span>` : ''}
          </div>

          <!-- Barra de bloques interactiva -->
          <div class="barra-series">
            ${estadoSeries.map((hecho, idx) => `
              <div class="bloque-serie ${hecho ? 'hecho' : ''}" data-item-id="${item.id}" data-serie-idx="${idx}">
                ${hecho ? '✓' : idx + 1}
              </div>
            `).join('')}
          </div>

          <!-- TARJETA 4: FORMULARIO TOP SET (oculta hasta que el alumno la abre) -->
          ${esTopSetActivo ? `
            <div style="background:#1e293b; padding:12px; border-radius:10px; margin-top:12px; border-left:4px solid #58cc02;">
              <strong style="color:#58cc02; font-size:0.9rem;">Registrar Top Set (Serie más pesada del día)</strong>
              <form id="form-top-set-${item.id}" class="row" style="gap:8px; margin-top:8px; flex-wrap:wrap;">
                <input type="number" id="ts-peso-${item.id}" placeholder="Kg" required style="width:70px; background:#0f172a;" value="${ultimaCarga ? ultimaCarga.peso_kg : ''}" />
                <input type="number" id="ts-reps-${item.id}" placeholder="Reps" required style="width:70px; background:#0f172a;" value="${ultimaCarga ? ultimaCarga.repeticiones : ''}" />
                <button type="submit" class="duo-btn">Guardar</button>
              </form>
            </div>
          ` : `
            <button class="duo-btn" style="width:100%; padding:10px; font-size:0.85rem;" data-abrir-topset="${item.id}">
              ✏️ Registrar Top Set
            </button>
          `}
        </div>
      `;
    }).join('');

    // Si hay cronómetro activo, mostrarlo arriba
    if (cronometroResto) {
      actualizarContadorCronometro();
    }
  }

  function enlazarEventos() {
    // Cambio de módulo (Fuerza / Híbrido)
    document.querySelectorAll('[data-mod]').forEach(btn => {
      btn.onclick = (e) => {
        moduloActivo = e.target.dataset.mod;
        renderInterfaz();
      };
    });

    // Clic en día del carrusel
    document.querySelectorAll('.dia-card').forEach(card => {
      card.onclick = (e) => {
        const num = Number(card.dataset.diaNum);
        diaSeleccionadoNum = num;
        renderCarruselDias();
        renderEjercicios();
        enlazarEventos();
      };
    });

    // Clic en bloque de serie (dispara descanso)
    document.querySelectorAll('.bloque-serie').forEach(bloque => {
      bloque.onclick = (e) => {
        const itemId = bloque.dataset.itemId;
        const serieIdx = Number(bloque.dataset.serieIdx);

        seriesCompletadas[itemId][serieIdx] = !seriesCompletadas[itemId][serieIdx];
        renderEjercicios();
        enlazarEventos();

        // Si marcó una serie, iniciar cronómetro de descanso (60s)
        if (seriesCompletadas[itemId][serieIdx]) {
          iniciarCronometro(60);
        }
      };
    });

    // Abrir formulario Top Set
    document.querySelectorAll('[data-abrir-topset]').forEach(btn => {
      btn.onclick = (e) => {
        ejercicioTopSetActivo = btn.dataset.abrirTopSet;
        renderEjercicios();
        enlazarEventos();
      };
    });

    // Guardar Top Set (Tarjeta 4)
    document.querySelectorAll('[id^="form-top-set-"]').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const itemId = form.id.replace('form-top-set-', '');
        const item = rutinas.find(r => r.id === itemId);
        if (!item) return;

        const peso = Number(document.getElementById(`ts-peso-${itemId}`).value);
        const reps = Number(document.getElementById(`ts-reps-${itemId}`).value);

        // Guardar en Supabase
        await supabase.from('registros_series').insert({
          alumno_id: perfilAlumno.id,
          ejercicio_id: item.ejercicio_id,
          rutina_asignada_id: item.id,
          peso_kg: peso,
          repeticiones: reps,
          serie_nro: 1,
          modulo: moduloActivo
        });

        // Actualizar referencia local
        registrosHistorial[item.ejercicio_id] = { peso_kg: peso, repeticiones: reps };
        ejercicioTopSetActivo = null;

        // Disparar celebración Duolingo (Tarjeta 5 compacta)
        mostrarCelebracion({
          ejercicio: item.ejercicio,
          peso,
          reps
        });

        renderEjercicios();
        enlazarEventos();
      };
    });
  }

  // Cronómetro Duolingo simple
  function iniciarCronometro(segundos) {
    tiempoRestante = segundos;
    if (cronometroResto) clearInterval(cronometroResto);

    cronometroResto = setInterval(() => {
      if (tiempoRestante > 0) {
        tiempoRestante--;
        actualizarContadorCronometro();
      } else {
        clearInterval(cronometroResto);
        cronometroResto = null;
        const el = document.getElementById('banner-cronometro');
        if (el) el.remove();
      }
    }, 1000);
  }

  function actualizarContadorCronometro() {
    let el = document.getElementById('banner-cronometro');
    if (!el) {
      el = document.createElement('div');
      el.id = 'banner-cronometro';
      el.style.cssText = 'position:fixed; top:70px; right:20px; background:#1cb0f6; padding:8px 14px; border-radius:10px; color:#fff; font-weight:800; font-size:0.9rem; z-index:90; box-shadow:0 4px 10px rgba(0,0,0,0.3);';
      document.body.appendChild(el);
    }
    el.textContent = `⏱️ Descanso: ${tiempoRestante}s`;
  }

  // Tarjeta 5: Pantalla de victoria instantánea (auto-cierre)
  function mostrarCelebracion(meta) {
    const banner = document.getElementById('banner-celebracion');
    banner.style.display = 'block';
    banner.innerHTML = `
      <div class="row" style="justify-content:space-between; align-items:center;">
        <div>
          <strong style="font-size:1.1rem; color:#f8fafc;">¡Nuevo Top Set registrado! 🎉</strong>
          <div style="font-size:0.95rem; color:#bbf7d0; margin-top:2px;">
            ${meta.reps} reps × ${meta.peso} kg en ${meta.ejercicio}
          </div>
          <small style="opacity:0.8;">+20 XP · Tocá para cerrar</small>
        </div>
      </div>
    `;

    banner.onclick = () => {
      banner.style.display = 'none';
    };

    // Auto-cierro estilo Duolingo a los 5 segundos
    setTimeout(() => {
      banner.style.display = 'none';
    }, 5000);
  }
}
