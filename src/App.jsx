import { useState, useEffect, useRef } from 'react';
import * as Tone from 'tone';
import './index.css';

const CHORDS = [
  ['C4', 'Eb4', 'G4', 'Bb4'], // Cm7
  ['Ab3', 'C4', 'Eb4', 'G4'], // Abmaj7
  ['F3', 'Ab3', 'C4', 'Eb4'], // Fm7
  ['Bb3', 'D4', 'F4', 'Ab4'], // Bb7
];

const EQ_FREQS = [100, 300, 700, 1200, 2000, 3500, 5500, 8000, 11000, 15000];
const INSTRUMENT_NAMES = ['pad', 'bell', 'string', 'pluck', 'bass'];

const INSTRUMENT_CONFIGS = {
  pad: {
    Voice: Tone.FMSynth,
    maxPolyphony: 12,
    options: {
      volume: 0,
      oscillator: { type: 'sine' },
      modulation: { type: 'triangle' },
      envelope: { attack: 0.4, decay: 0.8, sustain: 0.7, release: 0.9 },
    },
  },
  bell: {
    Voice: Tone.FMSynth,
    maxPolyphony: 8,
    options: {
      volume: 0,
      oscillator: { type: 'sine' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.01, decay: 0.8, sustain: 0, release: 0.6 },
    },
  },
  string: {
    Voice: Tone.AMSynth,
    maxPolyphony: 8,
    options: {
      volume: 0,
      oscillator: { type: 'sawtooth' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.3, decay: 0.6, sustain: 0.6, release: 0.8 },
    },
  },
  pluck: {
    Voice: Tone.FMSynth,
    maxPolyphony: 6,
    options: {
      volume: 0,
      oscillator: { type: 'triangle' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.01, decay: 0.15, sustain: 0, release: 0.15 },
    },
  },
  bass: {
    Voice: Tone.FMSynth,
    maxPolyphony: 1,
    options: {
      volume: 0,
      oscillator: { type: 'triangle' },
      modulation: { type: 'square' },
      envelope: { attack: 0.03, decay: 0.4, sustain: 0.5, release: 0.25 },
    },
  },
};

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x11223344]).buffer)[0] === 0x44;
const packRgba32 = (r, g, b, a) => (
  IS_LITTLE_ENDIAN
    ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
);

const WATERFALL_LUT = (() => {
  const lut = new Uint32Array(256);
  lut[0] = packRgba32(10, 10, 26, 255); // #0a0a1a
  for (let v = 1; v < 256; v++) {
    const intensity = Math.pow(v / 255, 3);
    const h = 280 + intensity * 40;
    const l = Math.max(10, intensity * 70) / 100;
    const c = 1 - Math.abs(2 * l - 1);
    const hp = h / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const r1 = hp < 5 ? x : c;
    const b1 = hp < 5 ? c : x;
    const m = l - c / 2;
    lut[v] = packRgba32(
      Math.round((r1 + m) * 255),
      Math.round(m * 255),
      Math.round((b1 + m) * 255),
      255
    );
  }
  return lut;
})();

const createSynthRack = (outputNode, polyphonic) => {
  const rack = {};
  for (const name of INSTRUMENT_NAMES) {
    const cfg = INSTRUMENT_CONFIGS[name];
    if (polyphonic && cfg.maxPolyphony > 1) {
      rack[name] = new Tone.PolySynth({
        voice: cfg.Voice,
        maxPolyphony: cfg.maxPolyphony,
        options: cfg.options,
      }).connect(outputNode);
    } else {
      rack[name] = new cfg.Voice(cfg.options).connect(outputNode);
    }
  }
  return rack;
};

const releaseSynth = (synth, time) => {
  if (!synth) return;
  try {
    if (typeof synth.releaseAll === 'function') {
      synth.releaseAll(time);
    } else if (typeof synth.triggerRelease === 'function') {
      synth.triggerRelease(time);
    }
  } catch {
    // Ignore release errors if context is suspended or node was disposed
  }
};

const applySynthHarmonicity = (synth, value) => {
  if (!synth) return;
  try {
    if (synth.harmonicity) {
      synth.harmonicity.value = value;
    } else if (typeof synth.set === 'function') {
      synth.set({ harmonicity: value });
    }
  } catch {
    // Ignore parameter update errors before synth initialization
  }
};

const applySynthVolume = (synth, db) => {
  if (!synth) return;
  try {
    synth.volume.rampTo(db, 0.1);
  } catch {
    // Ignore volume ramp errors before synth initialization
  }
};

function App() {
  const [isPlaying, setIsPlaying] = useState(false);
  
  // Frequency states
  const [leftFreq, setLeftFreq] = useState(200);
  const [rightFreq, setRightFreq] = useState(210);
  
  // Volume states
  const [leftVol, setLeftVol] = useState(50);
  const [rightVol, setRightVol] = useState(50);

  // Wave types
  const [leftWaveType, setLeftWaveType] = useState('sine');
  const [rightWaveType, setRightWaveType] = useState('sine');

  // Random Shift state
  const [isRandomShift, setIsRandomShift] = useState(false);
  const [randomIntensity, setRandomIntensity] = useState(10);

  // Orbit state
  const [isOrbiting, setIsOrbiting] = useState(false);
  const [orbitSpeed, setOrbitSpeed] = useState(1);

  // Procedural state
  const [isProceduralOn, setIsProceduralOn] = useState(false);
  const [proceduralMode, setProceduralMode] = useState('B'); // Default to Binaural Beats
  const [activeInstruments, setActiveInstruments] = useState({ pad: true, bell: false, string: false, pluck: false, bass: false });
  const [synthIntervals, setSynthIntervals] = useState({ pad: 2000, bell: 1000, string: 4000, pluck: 500, bass: 3000 });
  const [synthVolumes, setSynthVolumes] = useState({ pad: 75, bell: 50, string: 60, pluck: 80, bass: 70 });
  const [synthHarmonicity, setSynthHarmonicity] = useState({ pad: 1.5, bell: 2, string: 1, pluck: 1.2, bass: 0.5 });
  const [isAutoPilotOn, setIsAutoPilotOn] = useState(false);

  // Drop Mode state
  const [isDropModeOn, setIsDropModeOn] = useState(false);
  const [dropPhase, setDropPhase] = useState('normal'); // 'normal', 'buildup', 'drop'

  // EQ Limiter state
  const [eqGains, setEqGains] = useState(Array(10).fill(0));
  const isDrawingEqRef = useRef(false);
  const eqFiltersRef = useRef(null);
  const eqGainsRef = useRef(eqGains);
  useEffect(() => { eqGainsRef.current = eqGains; }, [eqGains]);

  const synthIntervalsRef = useRef(synthIntervals);
  useEffect(() => { synthIntervalsRef.current = synthIntervals; }, [synthIntervals]);

  // Words states
  const [leftWord, setLeftWord] = useState('focus');
  const [rightWord, setRightWord] = useState('relax');
  const [wordLoading, setWordLoading] = useState({ left: false, right: false });
  const [loopWords, setLoopWords] = useState(false);
  
  const loopRef = useRef(false);
  useEffect(() => { loopRef.current = loopWords; }, [loopWords]);

  const activeSideRef = useRef({ left: false, right: false });
  const audioCache = useRef({});

  // Audio Context and Nodes references
  const audioCtxRef = useRef(null);
  const leftOscRef = useRef(null);
  const rightOscRef = useRef(null);
  const leftGainRef = useRef(null);
  const rightGainRef = useRef(null);
  const leftPannerRef = useRef(null);
  const rightPannerRef = useRef(null);
  const mixBusRef = useRef(null);
  const analyserRef = useRef(null);
  const visualizerCanvasRef = useRef(null);
  const waterfallCanvasRef = useRef(null);
  const visualizerAnimRef = useRef(null);
  const isOrbitingRef = useRef(isOrbiting);
  useEffect(() => { isOrbitingRef.current = isOrbiting; }, [isOrbiting]);

  // Procedural Engine Refs
  const procMixRef = useRef(null);
  const procSynthsRef = useRef(null);
  const procLeftSynthsRef = useRef(null);
  const procRightSynthsRef = useRef(null);
  const toneLeftPannerRef = useRef(null);
  const toneRightPannerRef = useRef(null);
  const intervalsRef = useRef({});
  const lastNoteTimeRef = useRef({});
  const prevHarmonicityRef = useRef({});
  const prevVolumesRef = useRef({});
  const preDropStateRef = useRef(null);
  const leftFreqRef = useRef(leftFreq);
  const rightFreqRef = useRef(rightFreq);
  const proceduralModeRef = useRef(proceduralMode);
  const activeInstrumentsRef = useRef(activeInstruments);
  const synthVolumesRef = useRef(synthVolumes);
  const synthHarmonicityRef = useRef(synthHarmonicity);

  useEffect(() => { leftFreqRef.current = leftFreq; }, [leftFreq]);
  useEffect(() => { rightFreqRef.current = rightFreq; }, [rightFreq]);
  useEffect(() => { proceduralModeRef.current = proceduralMode; }, [proceduralMode]);
  useEffect(() => { activeInstrumentsRef.current = activeInstruments; }, [activeInstruments]);
  useEffect(() => { synthVolumesRef.current = synthVolumes; }, [synthVolumes]);
  useEffect(() => { synthHarmonicityRef.current = synthHarmonicity; }, [synthHarmonicity]);

  useEffect(() => {
    // Initialize AudioContext on first play to comply with browser autoplay policies
    if (isPlaying && !audioCtxRef.current) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = new AudioContext();
    }
  }, [isPlaying]);

  useEffect(() => {
    if (eqFiltersRef.current && audioCtxRef.current) {
      eqGains.forEach((gain, i) => {
        if (eqFiltersRef.current[i]) {
          eqFiltersRef.current[i].gain.setTargetAtTime(gain, audioCtxRef.current.currentTime, 0.1);
        }
      });
    }
  }, [eqGains]);

  const initAudioGraph = () => {
    if (!audioCtxRef.current) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = new AudioContext();
    }
    
    if (Tone.context.rawContext !== audioCtxRef.current) {
      Tone.setContext(audioCtxRef.current);
    }

    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    if (Tone.context.state === 'suspended') {
      Tone.context.resume();
    }
    
    const ctx = audioCtxRef.current;
    
    if (!mixBusRef.current) {
      mixBusRef.current = ctx.createGain();

      eqFiltersRef.current = EQ_FREQS.map((freq, i) => {
        const filter = ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.414;
        filter.gain.value = eqGainsRef.current[i] ?? 0;
        return filter;
      });

      mixBusRef.current.connect(eqFiltersRef.current[0]);
      for (let i = 0; i < eqFiltersRef.current.length - 1; i++) {
        eqFiltersRef.current[i].connect(eqFiltersRef.current[i + 1]);
      }

      // Prevent clipping when multiple instruments and bass drops sum together
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.15;

      analyserRef.current = ctx.createAnalyser();
      analyserRef.current.fftSize = 2048;
      analyserRef.current.smoothingTimeConstant = 0.8;
      analyserRef.current.minDecibels = -90;
      analyserRef.current.maxDecibels = -10;

      eqFiltersRef.current[eqFiltersRef.current.length - 1].connect(compressor);
      compressor.connect(analyserRef.current);
      analyserRef.current.connect(ctx.destination);
    }
  };

  const releaseAllSynths = (instruments = INSTRUMENT_NAMES) => {
    const groups = [procSynthsRef.current, procLeftSynthsRef.current, procRightSynthsRef.current];
    for (const group of groups) {
      if (!group) continue;
      for (const inst of instruments) {
        releaseSynth(group[inst]);
      }
    }
  };

  const syncOrbitConnections = ({ tones = true, procedural = true } = {}) => {
    if (!isOrbitingRef.current || !lfoRef.current || !lfoInverterRef.current) return;
    if (tones) {
      if (leftPannerRef.current) {
        leftPannerRef.current.pan.value = 0;
        lfoRef.current.connect(leftPannerRef.current.pan);
      }
      if (rightPannerRef.current) {
        rightPannerRef.current.pan.value = 0;
        lfoInverterRef.current.connect(rightPannerRef.current.pan);
      }
    }
    if (procedural) {
      if (toneLeftPannerRef.current) {
        toneLeftPannerRef.current.pan.value = 0;
        Tone.connect(lfoRef.current, toneLeftPannerRef.current.pan);
      }
      if (toneRightPannerRef.current) {
        toneRightPannerRef.current.pan.value = 0;
        Tone.connect(lfoInverterRef.current, toneRightPannerRef.current.pan);
      }
    }
  };

  const ensureOrbitLfo = (targets) => {
    if (!isOrbitingRef.current) return;
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const wasNew = !lfoRef.current;
    if (wasNew) {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = orbitSpeedRef.current / (2 * Math.PI);

      const inverter = ctx.createGain();
      inverter.gain.value = -1;
      lfo.connect(inverter);

      lfo.start();
      lfoRef.current = lfo;
      lfoInverterRef.current = inverter;
    }
    syncOrbitConnections(wasNew ? { tones: true, procedural: true } : targets);
  };

  const restorePreDropSnapshot = () => {
    if (!preDropStateRef.current) return;
    const snap = preDropStateRef.current;
    setActiveInstruments(snap.activeInstruments);
    setSynthIntervals(snap.synthIntervals);
    setSynthVolumes(snap.synthVolumes);
    setSynthHarmonicity(snap.synthHarmonicity);
    preDropStateRef.current = null;
  };

  const initProceduralEngine = () => {
    initAudioGraph();

    if (procSynthsRef.current) return;

    if (!procMixRef.current) {
      procMixRef.current = new Tone.Gain(0.75);

      const delay = new Tone.FeedbackDelay({ delayTime: 0.25, feedback: 0.28, wet: 0.2 });
      const reverb = new Tone.Reverb({ decay: 2.2, wet: 0.4 });

      procMixRef.current.chain(delay, reverb);
      Tone.connect(reverb, mixBusRef.current);
    }

    procSynthsRef.current = createSynthRack(procMixRef.current, true);

    if (!toneLeftPannerRef.current) {
      toneLeftPannerRef.current = new Tone.Panner(-1).connect(procMixRef.current);
    }
    if (!toneRightPannerRef.current) {
      toneRightPannerRef.current = new Tone.Panner(1).connect(procMixRef.current);
    }

    procLeftSynthsRef.current = createSynthRack(toneLeftPannerRef.current, false);
    procRightSynthsRef.current = createSynthRack(toneRightPannerRef.current, false);

    for (const inst of INSTRUMENT_NAMES) {
      const harm = synthHarmonicityRef.current[inst];
      const vol = synthVolumesRef.current[inst];
      const db = vol === 0 ? -60 : 20 * Math.log10(vol / 100);
      applySynthHarmonicity(procSynthsRef.current[inst], harm);
      applySynthHarmonicity(procLeftSynthsRef.current[inst], harm);
      applySynthHarmonicity(procRightSynthsRef.current[inst], harm);
      applySynthVolume(procSynthsRef.current[inst], db);
      applySynthVolume(procLeftSynthsRef.current[inst], db);
      applySynthVolume(procRightSynthsRef.current[inst], db);
      prevHarmonicityRef.current[inst] = harm;
      prevVolumesRef.current[inst] = vol;
    }

    ensureOrbitLfo({ tones: false, procedural: true });
  };

  useEffect(() => {
    if (!procSynthsRef.current) return;
    for (const inst of INSTRUMENT_NAMES) {
      const val = synthHarmonicity[inst];
      if (prevHarmonicityRef.current[inst] === val) continue;
      prevHarmonicityRef.current[inst] = val;
      applySynthHarmonicity(procSynthsRef.current[inst], val);
      applySynthHarmonicity(procLeftSynthsRef.current[inst], val);
      applySynthHarmonicity(procRightSynthsRef.current[inst], val);
    }
  }, [synthHarmonicity, isProceduralOn]);

  useEffect(() => {
    if (!procSynthsRef.current) return;
    for (const inst of INSTRUMENT_NAMES) {
      const vol = synthVolumes[inst];
      if (prevVolumesRef.current[inst] === vol) continue;
      prevVolumesRef.current[inst] = vol;
      const db = vol === 0 ? -60 : 20 * Math.log10(vol / 100);
      applySynthVolume(procSynthsRef.current[inst], db);
      applySynthVolume(procLeftSynthsRef.current[inst], db);
      applySynthVolume(procRightSynthsRef.current[inst], db);
    }
  }, [synthVolumes, isProceduralOn]);

  const currentChordIndexRef = useRef(0);
  const lastChordChangeRef = useRef(0);

  useEffect(() => {
    releaseAllSynths();
  }, [proceduralMode]);

  useEffect(() => {
    Object.values(intervalsRef.current).forEach(clearTimeout);
    intervalsRef.current = {};

    if (!isProceduralOn) {
      releaseAllSynths();
      return undefined;
    }

    for (const inst of INSTRUMENT_NAMES) {
      if (!activeInstruments[inst]) {
        releaseAllSynths([inst]);
        continue;
      }

      const playNote = () => {
        if (!procSynthsRef.current) return;

        const currentIntervalMs = Math.max(80, synthIntervalsRef.current[inst] || 2000);
        const scheduleTime = Math.max(Tone.now() + 0.04, (lastNoteTimeRef.current[inst] || 0) + 0.01);
        lastNoteTimeRef.current[inst] = scheduleTime;
        const duration = Math.max(0.05, (currentIntervalMs / 1000) * 0.75);

        if (proceduralModeRef.current === 'A') {
          const chordIndex = currentChordIndexRef.current;
          const chord = CHORDS[chordIndex];
          const synth = procSynthsRef.current[inst];

          if (inst === 'pad') {
            if (scheduleTime - lastChordChangeRef.current > 4) {
              currentChordIndexRef.current = (chordIndex + 1) % CHORDS.length;
              lastChordChangeRef.current = scheduleTime;
            }
            if (synth.activeVoices >= 8) {
              synth.releaseAll(scheduleTime);
            }
            synth.triggerAttackRelease(chord, duration, scheduleTime);
          } else if (inst === 'bass') {
            let root = chord[0];
            if (root.includes('4')) root = root.replace('4', '2');
            if (root.includes('3')) root = root.replace('3', '1');
            synth.triggerAttackRelease(root, Math.min(duration, 0.35), scheduleTime);
          } else {
            const octaves = inst === 'bell' ? ['4', '5'] : ['3', '4'];
            const noteNames = chord.map(n => n.replace(/[0-9]/g, ''));
            const noteName = noteNames[Math.floor(Math.random() * noteNames.length)];
            const note = noteName + octaves[Math.floor(Math.random() * octaves.length)];
            synth.triggerAttackRelease(note, duration, scheduleTime);
          }
        } else {
          procLeftSynthsRef.current[inst].triggerAttackRelease(leftFreqRef.current, duration, scheduleTime);
          procRightSynthsRef.current[inst].triggerAttackRelease(rightFreqRef.current, duration, scheduleTime);
        }

        intervalsRef.current[inst] = setTimeout(playNote, currentIntervalMs);
      };

      playNote();
    }

    return () => {
      Object.values(intervalsRef.current).forEach(clearTimeout);
      intervalsRef.current = {};
    };
  }, [isProceduralOn, activeInstruments]);

  useEffect(() => {
    let autoPilotTimer = null;
    const shouldRunDrift = isProceduralOn && (isAutoPilotOn || (isDropModeOn && dropPhase === 'normal'));
    if (shouldRunDrift) {
      autoPilotTimer = setInterval(() => {
        setSynthIntervals(prev => {
          const drift = (val, min, max, maxDelta) => {
            const delta = (Math.random() * 2 - 1) * maxDelta;
            return Math.max(min, Math.min(max, Math.round(val + delta)));
          };
          return {
            pad: drift(prev.pad, 1000, 5000, 400),
            bell: drift(prev.bell, 500, 2500, 200),
            string: drift(prev.string, 1000, 4000, 300),
            pluck: drift(prev.pluck, 200, 1200, 100),
            bass: drift(prev.bass, 2000, 7000, 500)
          };
        });
        setSynthHarmonicity(prev => {
          const drift = (val, min, max, maxDelta) => {
            const delta = (Math.random() * 2 - 1) * maxDelta;
            return Math.max(min, Math.min(max, Number((val + delta).toFixed(1))));
          };
          return {
            pad: drift(prev.pad, 0.5, 5, 1),
            bell: drift(prev.bell, 0.5, 8, 1.5),
            string: drift(prev.string, 0.5, 5, 1),
            pluck: drift(prev.pluck, 0.5, 4, 1),
            bass: drift(prev.bass, 0.1, 3, 0.5)
          };
        });

        setEqGains(prev => {
          return prev.map((gain, i) => {
            const delta = (Math.random() * 2 - 1) * 5;
            let target = gain + delta;
            if (i > 0) target = (target + prev[i - 1]) / 2;
            if (i < 9) target = (target + prev[i + 1]) / 2;
            return Math.max(-40, Math.min(0, target));
          });
        });
      }, 10000); // Every 10 seconds
    }

    return () => {
      if (autoPilotTimer) clearInterval(autoPilotTimer);
    };
  }, [isProceduralOn, isAutoPilotOn, isDropModeOn, dropPhase]);

  useEffect(() => {
    let mainTimer = null;
    let buildupInterval = null;

    if (isProceduralOn && isDropModeOn) {
      if (dropPhase === 'normal') {
        const waitTime = 15000 + Math.random() * 10000; // 15-25 seconds
        mainTimer = setTimeout(() => {
          preDropStateRef.current = {
            activeInstruments: { ...activeInstrumentsRef.current },
            synthIntervals: { ...synthIntervalsRef.current },
            synthVolumes: { ...synthVolumesRef.current },
            synthHarmonicity: { ...synthHarmonicityRef.current },
          };
          setDropPhase('buildup');
        }, waitTime);
      } else if (dropPhase === 'buildup') {
        releaseAllSynths(['bass']);
        setActiveInstruments({ pad: true, bell: true, string: true, pluck: true, bass: false });

        // Ensure starting volumes are audible and intervals aren't stuck at extreme auto-pilot values
        setSynthVolumes(prev => ({
          ...prev,
          pad: Math.max(60, prev.pad),
          bell: Math.max(60, prev.bell),
          string: Math.max(60, prev.string),
          pluck: Math.max(60, prev.pluck),
        }));
        setSynthIntervals(prev => ({
          ...prev,
          pad: Math.min(2000, prev.pad),
          bell: Math.min(1000, prev.bell),
          string: Math.min(2000, prev.string),
          pluck: Math.min(800, prev.pluck),
        }));

        // Over 10 seconds, accelerate speeds and volumes every 500ms
        let step = 0;
        const totalSteps = 20;
        buildupInterval = setInterval(() => {
          step++;
          setSynthIntervals(prev => ({
            pad: Math.max(600, Math.round(prev.pad * 0.92)),
            bell: Math.max(150, Math.round(prev.bell * 0.8)),
            string: Math.max(250, Math.round(prev.string * 0.85)),
            pluck: Math.max(80, Math.round(prev.pluck * 0.75)),
            bass: prev.bass
          }));
          setSynthVolumes(prev => ({
            pad: Math.min(100, Math.round(prev.pad + 1)),
            bell: Math.min(100, Math.round(prev.bell + 2)),
            string: Math.min(100, Math.round(prev.string + 1)),
            pluck: Math.min(100, Math.round(prev.pluck + 2)),
            bass: prev.bass
          }));

          if (step >= totalSteps) {
            clearInterval(buildupInterval);
            setDropPhase('drop');
          }
        }, 500);
      } else if (dropPhase === 'drop') {
        // Release buildup tails immediately so they don't overload or clip into the drop
        releaseAllSynths(['pad', 'bell', 'string', 'pluck']);
        setActiveInstruments({ pad: false, bell: false, string: false, pluck: false, bass: true });
        setSynthIntervals(prev => ({ ...prev, bass: 300 }));
        setSynthVolumes(prev => ({ ...prev, bass: 100 }));
        setSynthHarmonicity(prev => ({ ...prev, bass: 1.0 }));

        const dropTime = 15000 + Math.random() * 10000; // 15-25 seconds
        mainTimer = setTimeout(() => {
          releaseAllSynths(['bass']);
          restorePreDropSnapshot();
          setDropPhase('normal');
        }, dropTime);
      }
    } else {
      if (dropPhase !== 'normal') {
        releaseAllSynths();
        restorePreDropSnapshot();
        setDropPhase('normal');
      }
    }

    return () => {
      if (mainTimer) clearTimeout(mainTimer);
      if (buildupInterval) clearInterval(buildupInterval);
    };
  }, [isProceduralOn, isDropModeOn, dropPhase]);

  const lfoRef = useRef(null);
  const lfoInverterRef = useRef(null);
  const orbitSpeedRef = useRef(orbitSpeed);
  useEffect(() => { orbitSpeedRef.current = orbitSpeed; }, [orbitSpeed]);

  useEffect(() => {
    const teardownLfo = () => {
      if (lfoRef.current) {
        try { lfoRef.current.stop(); } catch { /* ignore if already stopped */ }
        lfoRef.current.disconnect();
        lfoRef.current = null;
      }
      if (lfoInverterRef.current) {
        lfoInverterRef.current.disconnect();
        lfoInverterRef.current = null;
      }
    };

    if (isOrbiting) {
      ensureOrbitLfo();
    } else {
      teardownLfo();
      if (leftPannerRef.current) leftPannerRef.current.pan.value = -1;
      if (rightPannerRef.current) rightPannerRef.current.pan.value = 1;
      if (toneLeftPannerRef.current) toneLeftPannerRef.current.pan.value = -1;
      if (toneRightPannerRef.current) toneRightPannerRef.current.pan.value = 1;
    }

    return teardownLfo;
  }, [isOrbiting]);

  useEffect(() => {
    if (isOrbiting && lfoRef.current && audioCtxRef.current) {
      lfoRef.current.frequency.setTargetAtTime(
        orbitSpeed / (2 * Math.PI),
        audioCtxRef.current.currentTime,
        0.05
      );
    }
  }, [orbitSpeed, isOrbiting]);

  const isVisualizerActive = isPlaying || isProceduralOn;

  useEffect(() => {
    if (!isVisualizerActive || !analyserRef.current || !visualizerCanvasRef.current || !waterfallCanvasRef.current) {
      return undefined;
    }

    const analyser = analyserRef.current;
    const vCanvas = visualizerCanvasRef.current;
    const vCtx = vCanvas.getContext('2d', { alpha: false });
    const wCanvas = waterfallCanvasRef.current;
    const wCtx = wCanvas.getContext('2d', { alpha: false });

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    const drawBins = Math.floor(bufferLength * 0.7);

    const vWidth = vCanvas.width;
    const vHeight = vCanvas.height;
    const barWidth = (vWidth / drawBins) * 2.5;
    const barStep = barWidth + 1;
    const visibleBarCount = Math.min(drawBins, Math.ceil(vWidth / barStep));

    // Reuse a single gradient across all frames instead of allocating per bar per frame
    const barGradient = vCtx.createLinearGradient(0, vHeight, 0, 0);
    barGradient.addColorStop(0, '#a855f7');
    barGradient.addColorStop(1, '#ec4899');

    vCtx.fillStyle = '#0a0a1a';
    vCtx.fillRect(0, 0, vWidth, vHeight);

    const wWidth = wCanvas.width;
    const wHeight = wCanvas.height;
    const wImageData = wCtx.createImageData(wWidth, wHeight);
    const wPixels = new Uint32Array(wImageData.data.buffer);
    wPixels.fill(WATERFALL_LUT[0]);
    wCtx.putImageData(wImageData, 0, 0);

    const binMap = new Uint16Array(wWidth);
    for (let i = 0; i < wWidth; i++) {
      binMap[i] = Math.floor((i / wWidth) * drawBins);
    }

    const draw = () => {
      visualizerAnimRef.current = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArray);

      // --- 1. Draw Bars ---
      vCtx.fillStyle = 'rgba(10, 10, 26, 0.5)';
      vCtx.fillRect(0, 0, vWidth, vHeight);

      vCtx.fillStyle = barGradient;
      let x = 0;
      for (let i = 0; i < visibleBarCount; i++) {
        const value = dataArray[i];
        if (value > 0) {
          const barHeight = (value / 255) * vHeight;
          vCtx.fillRect(x, vHeight - barHeight, barWidth, barHeight);
        }
        x += barStep;
      }

      // --- Draw EQ Limit Curve ---
      vCtx.beginPath();
      vCtx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      vCtx.lineWidth = 3;
      vCtx.lineJoin = 'round';

      const maxFreq = ((audioCtxRef.current?.sampleRate || 44100) / 2) * 0.7;
      const currentEq = eqGainsRef.current;

      for (let i = 0; i < EQ_FREQS.length; i++) {
        const eqX = (EQ_FREQS[i] / maxFreq) * vWidth;
        const eqY = (currentEq[i] / -40) * vHeight;
        if (i === 0) {
          vCtx.moveTo(eqX, eqY);
        } else {
          vCtx.lineTo(eqX, eqY);
        }
      }
      vCtx.stroke();

      // --- 2. Draw Waterfall (single ImageData blit, zero CSS color string parses) ---
      wPixels.copyWithin(wWidth, 0, wWidth * (wHeight - 1));
      for (let i = 0; i < wWidth; i++) {
        wPixels[i] = WATERFALL_LUT[dataArray[binMap[i]]];
      }
      wCtx.putImageData(wImageData, 0, 0);
    };

    draw();

    return () => {
      if (visualizerAnimRef.current) {
        cancelAnimationFrame(visualizerAnimRef.current);
        visualizerAnimRef.current = null;
      }
    };
  }, [isVisualizerActive]);

  const togglePlay = () => {
    if (!isPlaying) {
      startTones();
    } else {
      stopTones();
    }
    setIsPlaying(!isPlaying);
  };

  const startTones = () => {
    initAudioGraph();
    const ctx = audioCtxRef.current;
    const muteCarrier = isProceduralOn && proceduralMode === 'B';

    // Left Channel Setup
    leftOscRef.current = ctx.createOscillator();
    leftGainRef.current = ctx.createGain();
    leftPannerRef.current = ctx.createStereoPanner();
    leftPannerRef.current.pan.value = -1;

    leftOscRef.current.type = leftWaveType;
    leftOscRef.current.frequency.setValueAtTime(leftFreq, ctx.currentTime);
    leftGainRef.current.gain.setValueAtTime(muteCarrier ? 0 : leftVol / 100, ctx.currentTime);

    leftOscRef.current.connect(leftGainRef.current);
    leftGainRef.current.connect(leftPannerRef.current);
    leftPannerRef.current.connect(mixBusRef.current);

    // Right Channel Setup
    rightOscRef.current = ctx.createOscillator();
    rightGainRef.current = ctx.createGain();
    rightPannerRef.current = ctx.createStereoPanner();
    rightPannerRef.current.pan.value = 1;

    rightOscRef.current.type = rightWaveType;
    rightOscRef.current.frequency.setValueAtTime(rightFreq, ctx.currentTime);
    rightGainRef.current.gain.setValueAtTime(muteCarrier ? 0 : rightVol / 100, ctx.currentTime);

    rightOscRef.current.connect(rightGainRef.current);
    rightGainRef.current.connect(rightPannerRef.current);
    rightPannerRef.current.connect(mixBusRef.current);
    rightOscRef.current.start();
    leftOscRef.current.start();

    ensureOrbitLfo({ tones: true, procedural: false });
  };

  const stopTones = () => {
    if (leftOscRef.current) {
      try { leftOscRef.current.stop(); } catch { /* ignore if already stopped */ }
      leftOscRef.current.disconnect();
      leftOscRef.current = null;
    }
    if (rightOscRef.current) {
      try { rightOscRef.current.stop(); } catch { /* ignore if already stopped */ }
      rightOscRef.current.disconnect();
      rightOscRef.current = null;
    }
    if (leftGainRef.current) {
      leftGainRef.current.disconnect();
      leftGainRef.current = null;
    }
    if (rightGainRef.current) {
      rightGainRef.current.disconnect();
      rightGainRef.current = null;
    }
    if (leftPannerRef.current) {
      leftPannerRef.current.disconnect();
      leftPannerRef.current = null;
    }
    if (rightPannerRef.current) {
      rightPannerRef.current.disconnect();
      rightPannerRef.current = null;
    }
  };

  // Update wave types dynamically
  useEffect(() => {
    if (leftOscRef.current) {
      leftOscRef.current.type = leftWaveType;
    }
  }, [leftWaveType]);

  useEffect(() => {
    if (rightOscRef.current) {
      rightOscRef.current.type = rightWaveType;
    }
  }, [rightWaveType]);

  // Update frequencies dynamically
  useEffect(() => {
    if (leftOscRef.current && audioCtxRef.current) {
      leftOscRef.current.frequency.setTargetAtTime(leftFreq, audioCtxRef.current.currentTime, 0.2);
    }
  }, [leftFreq]);

  useEffect(() => {
    if (rightOscRef.current && audioCtxRef.current) {
      rightOscRef.current.frequency.setTargetAtTime(rightFreq, audioCtxRef.current.currentTime, 0.2);
    }
  }, [rightFreq]);

  // Random frequency shifting
  useEffect(() => {
    let interval;
    if (isRandomShift && isPlaying) {
      interval = setInterval(() => {
        setLeftFreq(prev => {
          const delta = (Math.random() * (randomIntensity * 2)) - randomIntensity;
          return Math.max(50, Math.min(1000, Number((prev + delta).toFixed(1))));
        });
        setRightFreq(prev => {
          const delta = (Math.random() * (randomIntensity * 2)) - randomIntensity;
          return Math.max(50, Math.min(1000, Number((prev + delta).toFixed(1))));
        });
      }, 500); // Shift every 500ms
    }
    return () => clearInterval(interval);
  }, [isRandomShift, isPlaying, randomIntensity]);

  // Update volumes dynamically
  useEffect(() => {
    if (leftGainRef.current && audioCtxRef.current) {
      const targetVol = (isProceduralOn && proceduralMode === 'B') ? 0 : (leftVol / 100);
      leftGainRef.current.gain.setTargetAtTime(targetVol, audioCtxRef.current.currentTime, 0.1);
    }
  }, [leftVol, isProceduralOn, proceduralMode]);

  useEffect(() => {
    if (rightGainRef.current && audioCtxRef.current) {
      const targetVol = (isProceduralOn && proceduralMode === 'B') ? 0 : (rightVol / 100);
      rightGainRef.current.gain.setTargetAtTime(targetVol, audioCtxRef.current.currentTime, 0.1);
    }
  }, [rightVol, isProceduralOn, proceduralMode]);

  // Fetch and play dictionary audio
  const fetchAndPlayWord = async (input, panValue, side) => {
    if (!input) return;
    
    if (activeSideRef.current[side]) {
      // If already playing, this acts as a stop button
      activeSideRef.current[side] = false;
      setWordLoading(prev => ({ ...prev, [side]: false }));
      return;
    }

    // Split by space or comma and remove empty strings
    const words = input.split(/[\s,]+/).filter(w => w.trim().length > 0);
    if (words.length === 0) return;

    activeSideRef.current[side] = true;
    setWordLoading(prev => ({ ...prev, [side]: true }));
    
    do {
      for (const word of words) {
        if (!activeSideRef.current[side]) break;

        let audioBuffer = audioCache.current[word.toLowerCase()];

        if (!audioBuffer) {
          try {
            const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
            const data = await response.json();
            
            let audioUrl = null;
            if (Array.isArray(data) && data.length > 0) {
              // Find the first phonetic with an audio url
              const phonetic = data[0].phonetics.find(p => p.audio && p.audio.length > 0);
              if (phonetic) {
                audioUrl = phonetic.audio;
              }
            }
            
            if (audioUrl) {
              const audioResponse = await fetch(audioUrl);
              const arrayBuffer = await audioResponse.arrayBuffer();
              
              initAudioGraph();
              
              audioBuffer = await audioCtxRef.current.decodeAudioData(arrayBuffer);
              audioCache.current[word.toLowerCase()] = audioBuffer;
            }
          } catch (err) {
            console.error("Error playing word:", err);
          }
        }
        
        if (!activeSideRef.current[side]) break;

        if (audioBuffer) {
          initAudioGraph();
          
          const source = audioCtxRef.current.createBufferSource();
          source.buffer = audioBuffer;
          
          const panner = audioCtxRef.current.createStereoPanner();
          panner.pan.value = panValue;
          
          source.connect(panner);
          panner.connect(mixBusRef.current);
          source.start();

          // Wait for the audio to finish playing plus a small gap
          await new Promise(resolve => setTimeout(resolve, (audioBuffer.duration * 1000) + 300));
        } else {
          console.warn(`Could not find audio for the word "${word}". Skipping.`);
        }
      }
    } while (activeSideRef.current[side] && loopRef.current);
    
    activeSideRef.current[side] = false;
    setWordLoading(prev => ({ ...prev, [side]: false }));
  };

  const playLeftWord = () => fetchAndPlayWord(leftWord, -1, 'left');
  const playRightWord = () => fetchAndPlayWord(rightWord, 1, 'right');
  
  const playBothWords = () => {
    playLeftWord();
    playRightWord();
  };

  const updateEqFromEvent = (e) => {
    if (!visualizerCanvasRef.current) return;
    const rect = visualizerCanvasRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    
    const maxFreq = ((audioCtxRef.current?.sampleRate || 44100) / 2) * 0.7;
    const freqAtX = (x / rect.width) * maxFreq;

    let closestIndex = 0;
    let minDiff = Infinity;
    for (let i = 0; i < EQ_FREQS.length; i++) {
      const diff = Math.abs(EQ_FREQS[i] - freqAtX);
      if (diff < minDiff) {
        minDiff = diff;
        closestIndex = i;
      }
    }
    
    const gain = ((y / rect.height) * -40);
    
    setEqGains(prev => {
      const next = [...prev];
      next[closestIndex] = Math.max(-40, Math.min(0, gain));
      if (closestIndex > 0) next[closestIndex - 1] = (next[closestIndex - 1] + next[closestIndex]) / 2;
      if (closestIndex < 9) next[closestIndex + 1] = (next[closestIndex + 1] + next[closestIndex]) / 2;
      return next;
    });
  };

  const handlePointerDown = (e) => {
    isDrawingEqRef.current = true;
    updateEqFromEvent(e);
    e.target.setPointerCapture(e.pointerId);
  };
  
  const handlePointerMove = (e) => {
    if (!isDrawingEqRef.current) return;
    updateEqFromEvent(e);
  };
  
  const handlePointerUp = (e) => {
    isDrawingEqRef.current = false;
    if (e.target.hasPointerCapture?.(e.pointerId)) {
      e.target.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="app-container">
      <div className="header">
          <h1>Binaural Odyssey</h1>
          <p className="subtitle">Tune your frequencies. Explore new dimensions.</p>
          
          <div className="visualizer-container">
            <canvas 
              ref={visualizerCanvasRef} 
              width="600" height="80" 
              className="visualizer-bars"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            ></canvas>
            <canvas ref={waterfallCanvasRef} width="600" height="60" className="visualizer-waterfall"></canvas>
          </div>
      </div>

      <div className="glass-panel">
        <div className="master-controls">
          <button 
            className={`btn ${isPlaying ? 'active' : ''}`} 
            onClick={togglePlay}
          >
            {isPlaying ? 'STOP TONES' : 'PLAY TONES'}
          </button>
          <button 
            className={`btn ${isRandomShift ? 'active' : ''}`} 
            onClick={() => setIsRandomShift(!isRandomShift)}
            style={{ marginLeft: '1rem' }}
          >
            {isRandomShift ? 'RANDOM SHIFT ON' : 'RANDOM SHIFT OFF'}
          </button>
          <button 
            className={`btn ${isOrbiting ? 'active' : ''}`} 
            onClick={() => setIsOrbiting(!isOrbiting)}
            style={{ marginLeft: '1rem' }}
          >
            {isOrbiting ? '3D ORBIT ON' : '3D ORBIT OFF'}
          </button>
        </div>

        {isRandomShift && (
          <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
            <label style={{ color: 'var(--text-secondary)', display: 'block', marginBottom: '0.5rem' }}>
              Randomness Intensity (±{randomIntensity} Hz)
            </label>
            <input 
              type="range" 
              min="1" max="400" 
              value={randomIntensity} 
              onChange={(e) => setRandomIntensity(Number(e.target.value))}
              style={{ maxWidth: '300px', margin: '0 auto', display: 'block' }}
            />
          </div>
        )}

        {isOrbiting && (
          <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
            <label style={{ color: 'var(--text-secondary)', display: 'block', marginBottom: '0.5rem' }}>
              Orbit Speed ({orbitSpeed}x)
            </label>
            <input 
              type="range" 
              min="0.1" max="5" step="0.1"
              value={orbitSpeed} 
              onChange={(e) => setOrbitSpeed(Number(e.target.value))}
              style={{ maxWidth: '300px', margin: '0 auto', display: 'block' }}
            />
          </div>
        )}

        <div className="procedural-controls" style={{ textAlign: 'center', marginBottom: '2rem', padding: '1.5rem', background: 'rgba(255,255,255,0.05)', borderRadius: '12px' }}>
          <h3 style={{ marginTop: 0, marginBottom: '1rem' }}>Synthetic Instrument Looper</h3>
          <div>
            <button
              className={`btn ${isProceduralOn ? 'active' : ''}`}
              onClick={async () => {
                if (!isProceduralOn) {
                  initAudioGraph();
                  initProceduralEngine();
                  await Tone.start();
                  if (Tone.context.state === 'suspended') {
                    await Tone.context.resume();
                  }
                  setIsProceduralOn(true);
                } else {
                  setIsProceduralOn(false);
                }
              }}
            >
              {isProceduralOn ? 'LOOPER ON' : 'LOOPER OFF'}
            </button>
            <button
              className="btn"
              style={{ marginLeft: '1rem', background: '#ff4444', borderColor: '#ff4444' }}
              onClick={async () => {
                initAudioGraph();
                await Tone.start();
                if (Tone.context.state === 'suspended') Tone.context.resume();
                initProceduralEngine();
                if (procSynthsRef.current) {
                  const now = Tone.now() + 0.04;
                  procSynthsRef.current.pad.triggerAttackRelease("C4", "8n", now);
                  procSynthsRef.current.bell.triggerAttackRelease("E4", "8n", now + 0.5);
                  procSynthsRef.current.string.triggerAttackRelease("G4", "8n", now + 1.0);
                  console.log("Triggered Debug Notes: Pad (C4), Bell (E4), String (G4)");
                } else {
                  console.error("Synths not initialized!");
                }
              }}
            >
              DEBUG INSTRUMENTS
            </button>
          </div>
          
          {isProceduralOn && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', marginTop: '1.5rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: 'bold' }}>
                <input 
                  type="checkbox" 
                  checked={isAutoPilotOn} 
                  onChange={() => {
                    setIsAutoPilotOn(!isAutoPilotOn);
                    if (!isAutoPilotOn) setIsDropModeOn(false);
                  }} 
                  style={{ accentColor: 'var(--accent-pink)' }}
                />
                🚀 Generative Auto-Pilot (Ambient Randomization)
              </label>
              
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: 'bold', color: isDropModeOn ? '#ec4899' : 'inherit' }}>
                <input 
                  type="checkbox" 
                  checked={isDropModeOn} 
                  onChange={() => {
                    setIsDropModeOn(!isDropModeOn);
                    if (!isDropModeOn) setIsAutoPilotOn(false);
                  }} 
                  style={{ accentColor: '#ec4899' }}
                />
                🎧 EDM Drop Mode (Buildups & Drops)
              </label>
              
              {isDropModeOn && (
                <div className={`drop-phase-badge ${dropPhase}`}>
                  PHASE: {dropPhase}
                </div>
              )}
            </div>
          )}

          {isProceduralOn && (
            <>
              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'center', gap: '2rem' }}>
                <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <input 
                    type="radio" 
                    name="procMode" 
                    checked={proceduralMode === 'A'} 
                    onChange={() => setProceduralMode('A')} 
                    style={{ accentColor: 'var(--accent-pink)' }}
                  />
                  Option A: Ambient Backing Track
                </label>
                <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <input 
                    type="radio" 
                    name="procMode" 
                    checked={proceduralMode === 'B'} 
                    onChange={() => setProceduralMode('B')} 
                    style={{ accentColor: 'var(--accent-pink)' }}
                  />
                  Option B: Binaural Beats
                </label>
              </div>
              
              <div style={{ marginTop: '2rem', display: 'flex', justifyContent: 'center', gap: '2.5rem', flexWrap: 'wrap' }}>
                {Object.keys(activeInstruments).map(inst => (
                  <div key={inst} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem', minWidth: '100px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', textTransform: 'capitalize', fontWeight: 'bold' }}>
                      <input 
                        type="checkbox" 
                        checked={activeInstruments[inst]} 
                        onChange={() => setActiveInstruments(prev => ({...prev, [inst]: !prev[inst]}))} 
                        style={{ accentColor: 'var(--accent-purple)' }}
                      /> 
                      {inst === 'pad' ? 'Soft Pad' : inst}
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem', opacity: activeInstruments[inst] ? 1 : 0.5, transition: 'opacity 0.2s' }}>
                      
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.1rem' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Speed: {synthIntervals[inst]}ms</span>
                        <input 
                          type="range" 
                          min="100" max="8000" step="50"
                          value={synthIntervals[inst]} 
                          onChange={(e) => setSynthIntervals(prev => ({...prev, [inst]: Number(e.target.value)}))} 
                          disabled={!activeInstruments[inst]}
                          style={{ accentColor: 'var(--accent-purple)', width: '90px' }}
                        />
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.1rem' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Vol: {synthVolumes[inst]}</span>
                        <input 
                          type="range" 
                          min="0" max="100" 
                          value={synthVolumes[inst]} 
                          onChange={(e) => setSynthVolumes(prev => ({...prev, [inst]: Number(e.target.value)}))} 
                          disabled={!activeInstruments[inst]}
                          style={{ accentColor: 'var(--accent-purple)', width: '90px' }}
                        />
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.1rem' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Harm: {synthHarmonicity[inst].toFixed(1)}</span>
                        <input 
                          type="range" 
                          min="0.1" max="10" step="0.1"
                          value={synthHarmonicity[inst]} 
                          onChange={(e) => setSynthHarmonicity(prev => ({...prev, [inst]: Number(e.target.value)}))} 
                          disabled={!activeInstruments[inst]}
                          style={{ accentColor: 'var(--accent-purple)', width: '90px' }}
                        />
                      </div>
                      
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="channels-container">
          {/* Left Channel */}
          <div className="channel left">
            <div className="channel-header">
              <h2>Left Ear</h2>
              <span className="frequency-display">{leftFreq} Hz</span>
            </div>
            
            <div className="control-group">
              <label>Waveform</label>
              <select value={leftWaveType} onChange={(e) => setLeftWaveType(e.target.value)} className="wave-select">
                <option value="sine">Sine</option>
                <option value="triangle">Triangle</option>
                <option value="square">Square</option>
                <option value="sawtooth">Sawtooth</option>
              </select>
            </div>
            
            <div className="control-group">
              <label>Frequency (Hz)</label>
              <input 
                type="range" 
                min="50" max="1000" 
                value={leftFreq} 
                onChange={(e) => setLeftFreq(Number(e.target.value))}
              />
            </div>
            
            <div className="control-group">
              <label>Volume</label>
              <input 
                type="range" 
                min="0" max="100" 
                value={leftVol} 
                onChange={(e) => setLeftVol(Number(e.target.value))}
              />
            </div>
          </div>

          {/* Right Channel */}
          <div className="channel right">
            <div className="channel-header">
              <h2>Right Ear</h2>
              <span className="frequency-display">{rightFreq} Hz</span>
            </div>
            
            <div className="control-group">
              <label>Waveform</label>
              <select value={rightWaveType} onChange={(e) => setRightWaveType(e.target.value)} className="wave-select">
                <option value="sine">Sine</option>
                <option value="triangle">Triangle</option>
                <option value="square">Square</option>
                <option value="sawtooth">Sawtooth</option>
              </select>
            </div>
            
            <div className="control-group">
              <label>Frequency (Hz)</label>
              <input 
                type="range" 
                min="50" max="1000" 
                value={rightFreq} 
                onChange={(e) => setRightFreq(Number(e.target.value))}
              />
            </div>
            
            <div className="control-group">
              <label>Volume</label>
              <input 
                type="range" 
                min="0" max="100" 
                value={rightVol} 
                onChange={(e) => setRightVol(Number(e.target.value))}
              />
            </div>
          </div>
        </div>

        <div className="word-player">
          <h3>Dual Word Stimulus</h3>
          
          <div className="word-inputs">
            {/* Left Word */}
            <div className="input-group">
              <label>Left Ear Word</label>
              <input 
                type="text" 
                className="text-input"
                value={leftWord}
                onChange={(e) => setLeftWord(e.target.value)}
                placeholder="e.g. focus"
              />
              <button 
                className="play-both-btn" 
                onClick={playLeftWord}
                style={wordLoading.left ? { borderColor: 'var(--accent-pink)', color: 'var(--accent-pink)' } : {}}
              >
                {wordLoading.left ? 'Stop Left' : 'Play Left'}
              </button>
            </div>

            {/* Right Word */}
            <div className="input-group">
              <label>Right Ear Word</label>
              <input 
                type="text" 
                className="text-input"
                value={rightWord}
                onChange={(e) => setRightWord(e.target.value)}
                placeholder="e.g. relax"
              />
              <button 
                className="play-both-btn" 
                onClick={playRightWord}
                style={wordLoading.right ? { borderColor: 'var(--accent-pink)', color: 'var(--accent-pink)' } : {}}
              >
                {wordLoading.right ? 'Stop Right' : 'Play Right'}
              </button>
            </div>
          </div>

          <div className="play-both-container" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--text-secondary)' }}>
              <input 
                type="checkbox" 
                checked={loopWords} 
                onChange={(e) => setLoopWords(e.target.checked)} 
                style={{ width: '1.2rem', height: '1.2rem', accentColor: 'var(--accent-purple)' }} 
              />
              Loop Words Continuously
            </label>
            <button className="btn" onClick={playBothWords}>
              Play Words Simultaneously
            </button>
          </div>
        </div>
        
      </div>
    </div>
  );
}

export default App;
