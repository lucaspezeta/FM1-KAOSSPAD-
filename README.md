# KAOSS-FM1 Studio

Workstation de síntese híbrida no navegador que une o **emulador real do M-VAVE FM-1** (CPU `pi32v2` em WebAssembly + `AudioWorklet`) com um **sintetizador FM/Touchpad XY inspirado no Korg Kaossilator KO-1**, integrados em um **chassi único 3D em Three.js**, controles por **knobs rotativos**, **tela touch interativa ampliável**, **Web MIDI** e mapeamento para mesa digitalizadora **Gaomon 1060 Pro**.

---

## Principais Recursos

### 1. Hardware Unificado em 3D (Three.js + WebGL)
- **Chassi único integrado** combinando o painel real do M-VAVE FM-1 (`fm1.glb` com fallback procedural), seus 8 knobs/encoders, 14 botões de painel, **tecladinho de 27 teclas** e o **Pad XY iluminado**.
- **Modos de câmera dedicados**: `STUDIO`, `FM-1`, `ZOOM LCD`, `PAD XY` e `TOPO`.
- **Tecladinho interativo 2D + 3D sincronizado** (`C` até `D+2`), além de suporte a teclado QWERTY do computador.

### 2. Emulação Real do M-VAVE FM-1 (WASM + AudioWorklet)
- Executa firmwares da comunidade e do catálogo de [`joakimeriksson/fm1-emu`](https://github.com/joakimeriksson/fm1-emu) (como `LOOM-8`, `Felucca`, `SLOOP`, `X0X`, `A22`, entre mais de 380 firmwares).
- Ajuste de **Clock CPU** (`60`, `80`, `100`, `120`, `160`, `200`, `240 MHz`).
- Importação de arquivos locais **`.fwsc` / `.bin`** e bancos FM DX7 **`.syx`** (32 vozes).
- Suporte a parâmetros na URL, por exemplo: `?fw=loom&mhz=100`.

### 3. Separação de Motores & Bypass Individual
- Botões independentes de **Bypass FM-1** e **Bypass Kaoss**, além dos modos rápidos **`SÓ FM-1`**, **`HÍBRIDO`** e **`SÓ KAOSS`**.
- LEDs de status no chassi 3D e bloqueio automático de roteamento para evitar conflito entre as bibliotecas ao tocar notas no Pad XY, teclado ou MIDI.

### 4. Tela Touch Interativa & Modo ZOOM (240×240 RGB565)
- Navegação por toque direto e **knobs rotativos** (sem listas suspensas) para selecionar firmwares, presets, escalas, oitavas, destino do eixo Y e roteamento da caneta.
- Botão **ZOOM** (e câmera **ZOOM LCD**) abrindo o visor `240×240` ampliado em pixel perfeito (`imageRendering: pixelated`) junto aos encoders (`SEL`, `PRST`, `ALG`, `K1–K4`) e botões físicos do painel.
- Alternância de paleta do display (`native`, `amber`, `white`, `paper`).

### 5. Pad XY Kaossilator & Trava de Mouse (Pointer Lock)
- Pad XY quantizado nas escalas do KO-1 (`Minor`, `Major`, `Dorian`, `Phrygian`, `Blues`, `Pentatonic`, `Japanese`, `Chromatic`, etc.) com controle de **Tom (`Key`)**, **Oitava**, **Span (1–3 oct)** e função **HOLD**.
- Botão **`TRAVAR MOUSE`** (`Pointer Lock API`): prende o cursor virtual dentro dos limites do Pad XY para performance contínua sem sair da área de toque, liberando notas e destravando com **`ESC`**.
- **Gate Arpeggiator** sincronizado ao BPM (`TAP` tempo + padrões rítmicos e controle de `GATE`).

### 6. Looper Multitimbre de 4 Pistas (A–D)
- **Pistas do FM-1 (WASM)**: gravam o **áudio PCM estéreo real** gerado pelo emulador no `AudioWorklet`, permitindo trocar de firmware ou colocar o FM-1 ao vivo em bypass enquanto o loop continua tocando com o timbre original gravado.
- **Pistas do Kaossilator**: congelam um **snapshot completo** do preset/filtro por pista e evento, mantendo o som original intacto mesmo após trocar o preset ativo no banco.

### 7. Gaomon 1060 Pro & Web MIDI Studio
- **Caneta Stylus**: leitura em tempo real de pressão (8192 níveis) e inclinação (`Tilt X/Y`), direcionáveis para *FM Index*, *Cutoff*, *Feedback*, *LFO Depth*, *Resonance/Drive* ou *Delay Send*.
- **28 Botões Programáveis**: mapeamento para as **12 Express Keys** (`K1–K12`) e **16 Soft Keys** (`S1–S16`) da Gaomon 1060 Pro com **Modo Learn**, exportação e importação em `.json`.
- **Web MIDI In/Out**: seleção de portas de entrada e saída, filtro por canal (`ALL` ou `1–16`), envio de notas/CCs e botão **MIDI Panic**.

---

## Tecnologias Utilizadas

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Gráficos 3D:** Three.js (`GLTFLoader`, `RoomEnvironment`, renderização adaptativa)
- **Áudio & Emulação:** Web Audio API, `AudioWorkletProcessor`, WebAssembly (`fm1_web.wasm`), Web MIDI API
- **Backend / Proxy:** Node.js + Express (servidor de desenvolvimento com Vite middleware e proxy local `/api/fm1-proxy` com cache para binários `.wasm`, `.glb` e `.fwsc`)

---

## Estrutura do Projeto

```text
├── public/
│   └── fm1-worklet.js          # AudioWorklet do FM-1 WASM com captura PCM para o Looper
├── src/
│   ├── audio/
│   │   └── kaossEngine.ts      # Sintetizador FM 4-OP (Kaoss), bus isolado de snapshots e loops PCM
│   ├── components/
│   │   ├── Fm1ThreeStage.tsx   # Palco 3D unificado (FM-1 + Teclado + Pad XY + Zoom LCD)
│   │   ├── KaossXyPad.tsx      # Pad XY 2D com Pointer Lock, stylus pressure/tilt e trilhas
│   │   ├── TouchEmulatedScreen.tsx # Tela 240x240, modo Zoom, configs, bypass e biblioteca FM-1
│   │   ├── RotaryKnob.tsx      # Knobs rotativos com arraste vertical e scroll
│   │   └── GaomonMidiStudio.tsx # Mapeamento da Gaomon 1060 Pro e roteador Web MIDI
│   ├── fm1/
│   │   ├── catalog.ts          # Catálogo de firmwares FM-1, escalas KO-1, patches e arpejos
│   │   ├── emulatorBridge.ts   # Ponte AudioWorklet/WASM, bypass e captura de AudioBuffer
│   │   └── fwsc.ts             # Inspetor de pacotes .fwsc (JieLi) e parser DX7 .syx
│   ├── App.tsx                 # Orquestração da workstation, looper híbrido, QWERTY e MIDI
│   └── index.css               # Estilos de chassi e botões de hardware
├── server.ts                   # Servidor Express + Vite + proxy de assets FM-1
├── index.html
├── metadata.json
└── package.json
```

---

## Como Executar Localmente

### Pré-requisitos
- **Node.js 22+**
- Navegador moderno com suporte a **Web Audio API**, **WebGL2** e (opcionalmente) **Web MIDI API**

### Instalação e Execução

```bash
# Instalar dependências
npm install

# Iniciar em modo desenvolvimento (porta 3000)
npm run dev
```

Acesse `http://localhost:3000` no navegador e clique em **LIGAR WORKSTATION / BOOT**.

### Build de Produção

```bash
# Verificar tipagem TypeScript
npm run lint

# Gerar build de produção em dist/
npm run build

# Executar servidor de produção
npm start
```

---

## Créditos e Referências

- **M-VAVE FM-1 Emulator & Firmwares:** [`joakimeriksson/fm1-emu`](https://github.com/joakimeriksson/fm1-emu) (`fm1_web.wasm`, `fm1.glb` e catálogo `firmwares.json`)
- **Conceito Touch Synth / Escalas:** Korg Kaossilator KO-1
- **Projeto Base Híbrido:** PZTART
