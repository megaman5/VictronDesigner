import { componentLoadLabel } from "@/lib/design-display";
import { Terminal, getComponentTerminals, getComponentDimensions, getBaseComponentDimensions, getOrientation, isDefaultOrientation, getLabelCounterTransform, mpptHasLoadOutput } from "@/lib/terminal-config";
import { FUSE_TYPES, getFuseType } from "@shared/protection-devices";

interface ComponentProperties {
  voltage?: number;
  capacity?: number;
  batteryType?: string;
  watts?: number;
  amps?: number;
  fuseRating?: number;
  [key: string]: any;
}

interface SchematicComponentProps {
  type: string;
  name: string;
  properties?: ComponentProperties;
  selected?: boolean;
  validationStatus?: "error" | "warning";
  onClick?: (e?: React.MouseEvent) => void;
  onTerminalClick?: (terminal: Terminal, e: React.MouseEvent) => void;
  highlightedTerminals?: string[]; // Terminal IDs to highlight
  viewMode?: 'standard' | 'load';
}

export function SchematicComponent({
  type,
  name,
  properties = {},
  selected,
  validationStatus,
  onClick,
  onTerminalClick,
  highlightedTerminals = [],
  viewMode = 'standard'
}: SchematicComponentProps) {
  // Terminals can vary per instance (e.g. MPPT models with a LOAD output, or
  // a custom component's own snapshotted terminal list)
  const terminals = getComponentTerminals(type, properties);
  // Custom components snapshot their own width/height too. `dims` is the
  // rotated footprint everything else works in; `baseDims` is the artwork's
  // natural size, which the renderer draws at before the CSS transform turns
  // it. Terminals are already rotated, so the overlay uses `dims` untouched.
  const dims = getComponentDimensions(type, properties);
  const baseDims = getBaseComponentDimensions(type, properties);
  const orientation = getOrientation(properties);
  const rotated = !isDefaultOrientation(orientation);
  const labelCounter = getLabelCounterTransform(orientation);

  const loadLabel = componentLoadLabel(type, properties);

  const handleTerminalClick = (terminal: Terminal, e: React.MouseEvent) => {
    console.log('Terminal clicked:', terminal.id, 'on component type:', type);
    e.stopPropagation();
    e.preventDefault();
    onTerminalClick?.(terminal, e);
  };

  const renderShape = () => {
    switch (type) {
      case "multiplus":
        return (
          <svg width="180" height="140" viewBox="0 0 180 140">
            {/* Main blue housing */}
            <rect x="10" y="10" width="160" height="120" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Top label area */}
            <rect x="20" y="20" width="140" height="30" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="90" y="32" textAnchor="middle" className="fill-white text-xs font-bold">MultiPlus</text>
            <text x="90" y="44" textAnchor="middle" className="fill-white text-[10px] opacity-90">Inverter/Charger</text>

            {/* LED indicators */}
            <circle cx="30" cy="65" r="4" fill="#00ff00" className="opacity-80" />
            <circle cx="45" cy="65" r="4" fill="#ffaa00" className="opacity-80" />
            <circle cx="60" cy="65" r="4" fill="#ff0000" className="opacity-80" />

            {/* Connection terminals */}
            <rect x="20" y="85" width="140" height="35" fill="black" fillOpacity="0.2" rx="3" />
            <text x="90" y="100" textAnchor="middle" className="fill-white text-[9px] font-semibold">AC IN    AC OUT    DC</text>
            <circle cx="40" cy="110" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="90" cy="110" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="140" cy="110" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />

            {/* Victron branding */}
            <text x="90" y="127" textAnchor="middle" className="fill-white text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "quattro":
        return (
          <svg width="240" height="150" viewBox="0 0 240 150">
            {/* Main blue housing */}
            <rect x="10" y="10" width="220" height="130" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Top label area */}
            <rect x="20" y="20" width="200" height="30" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="120" y="32" textAnchor="middle" className="fill-white text-xs font-bold">Quattro</text>
            <text x="120" y="44" textAnchor="middle" className="fill-white text-[10px] opacity-90">Inverter/Charger · 2x AC In</text>

            {/* LED indicators */}
            <circle cx="30" cy="65" r="4" fill="#00ff00" className="opacity-80" />
            <circle cx="45" cy="65" r="4" fill="#ffaa00" className="opacity-80" />
            <circle cx="60" cy="65" r="4" fill="#ff0000" className="opacity-80" />

            {/* Connection terminals */}
            <rect x="20" y="85" width="200" height="45" fill="black" fillOpacity="0.2" rx="3" />
            <text x="45" y="100" textAnchor="middle" className="fill-white text-[9px] font-semibold">AC IN 1</text>
            <text x="110" y="100" textAnchor="middle" className="fill-white text-[9px] font-semibold">AC IN 2</text>
            <text x="175" y="100" textAnchor="middle" className="fill-white text-[9px] font-semibold">AC OUT</text>
            <text x="217" y="100" textAnchor="middle" className="fill-white text-[9px] font-semibold">DC</text>
            <circle cx="45" cy="115" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="110" cy="115" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="175" cy="115" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="217" cy="115" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />

            {/* Victron branding */}
            <text x="120" y="137" textAnchor="middle" className="fill-white text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "argofet":
        return (
          <svg width="150" height="110" viewBox="0 0 150 110">
            {/* Main blue housing */}
            <rect x="10" y="10" width="130" height="90" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Label */}
            <text x="75" y="30" textAnchor="middle" className="fill-white text-xs font-bold">Argo FET</text>
            <text x="75" y="43" textAnchor="middle" className="fill-white text-[10px] opacity-90">Battery Isolator</text>

            {/* Isolator diagram: one input feeding three outputs */}
            <line x1="25" y1="60" x2="60" y2="60" stroke="white" strokeWidth="2" />
            <line x1="60" y1="35" x2="60" y2="85" stroke="white" strokeWidth="2" />
            <line x1="60" y1="35" x2="125" y2="35" stroke="white" strokeWidth="2" />
            <line x1="60" y1="60" x2="125" y2="60" stroke="white" strokeWidth="2" />
            <line x1="60" y1="85" x2="125" y2="85" stroke="white" strokeWidth="2" />
            {/* FET symbols (no voltage drop diodes) */}
            <polygon points="95,30 105,35 95,40" fill="white" />
            <polygon points="95,55 105,60 95,65" fill="white" />
            <polygon points="95,80 105,85 95,90" fill="white" />

            <text x="30" y="53" textAnchor="middle" className="fill-white text-[8px]">ALT</text>

            {/* Victron branding */}
            <text x="75" y="97" textAnchor="middle" className="fill-white text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "cyrix-ct":
        return (
          <svg width="130" height="90" viewBox="0 0 130 90">
            {/* Round relay housing on a plate */}
            <rect x="10" y="15" width="110" height="65" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />
            <circle cx="65" cy="47" r="26" fill="hsl(var(--victron-blue-light))" />

            {/* Label */}
            <text x="65" y="44" textAnchor="middle" className="fill-white text-[10px] font-bold">Cyrix-CT</text>
            <text x="65" y="56" textAnchor="middle" className="fill-white text-[8px] opacity-90">Combiner</text>

            {/* Battery posts */}
            <circle cx="22" cy="47" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="108" cy="47" r="5" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <text x="22" y="30" textAnchor="middle" className="fill-white text-[8px]">BAT1</text>
            <text x="108" y="30" textAnchor="middle" className="fill-white text-[8px]">BAT2</text>
          </svg>
        );

      case "mppt": {
        const mpptAmps = properties.maxCurrent || properties.amps || properties.current || 30;
        const maxPVVoltage = properties.maxPVVoltage || 100;
        const systemVoltage = properties.voltage || 12;
        return (
          <svg width="160" height="130" viewBox="0 0 160 130">
            {/* Main blue housing */}
            <rect x="10" y="10" width="140" height="110" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* LCD Display area */}
            <rect x="25" y="25" width="110" height="45" fill="#2a4a5a" rx="3" />
            <rect x="30" y="30" width="100" height="35" fill="#3d6d7a" rx="2" />

            {/* Display content */}
            <text x="80" y="42" textAnchor="middle" className="fill-cyan-300 text-xs font-mono">BULK</text>
            <text x="50" y="58" textAnchor="middle" className="fill-cyan-300 text-[10px] font-mono">PV {maxPVVoltage}V</text>
            <text x="110" y="58" textAnchor="middle" className="fill-cyan-300 text-[10px] font-mono">{mpptAmps}A</text>

            {/* Product label */}
            <text x="80" y="85" textAnchor="middle" className="fill-white text-xs font-bold">SmartSolar</text>
            <text x="80" y="98" textAnchor="middle" className="fill-white text-[10px]">MPPT {maxPVVoltage}|{mpptAmps}</text>

            {/* Connection terminals */}
            <circle cx="30" cy="108" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="50" cy="108" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="110" cy="108" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
            <circle cx="130" cy="108" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />

            <text x="40" y="122" textAnchor="middle" className="fill-white text-[8px]">PV</text>
            <text x="120" y="122" textAnchor="middle" className="fill-white text-[8px]">BATT</text>

            {/* LOAD output - only on the compact 75V/100V models */}
            {mpptHasLoadOutput(properties) && (
              <g>
                <circle cx="146" cy="60" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
                <circle cx="146" cy="80" r="4" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
                <text x="136" y="72" textAnchor="middle" className="fill-white text-[7px]">LOAD</text>
              </g>
            )}
          </svg>
        );
      }

      case "gx-touch":
        return <svg width="180" height="120" viewBox="0 0 180 120"><rect x="10" y="10" width="160" height="100" rx="8" fill="#172331" stroke="#64748b" strokeWidth="3"/><rect x="22" y="22" width="136" height="68" fill="#193c59"/><text x="90" y="53" textAnchor="middle" fill="white" fontSize="13">GX TOUCH</text><text x="90" y="76" textAnchor="middle" fill="#93c5fd" fontSize="11">{/70/.test(String(properties.model || name)) ? '70 — 7 inch' : /50/.test(String(properties.model || name)) ? '50 — 5 inch' : '50 / 70'}</text><text x="90" y="107" textAnchor="middle" fill="white" fontSize="9">HDMI + USB POWER</text></svg>;
      case "tank-sender":
        return <svg width="140" height="100" viewBox="0 0 140 100"><rect x="14" y="12" width="110" height="76" rx="8" fill="#334155" stroke="#94a3b8" strokeWidth="2"/><path d="M40 28v40h38" fill="none" stroke="#7dd3fc" strokeWidth="4"/><circle cx="78" cy="68" r="9" fill="#7dd3fc"/><text x="70" y="39" textAnchor="middle" fill="white" fontSize="10">RESISTIVE</text><text x="70" y="83" textAnchor="middle" fill="white" fontSize="9">TANK SENDER</text></svg>;
      case "cerbo":
        return (
          <svg width="180" height="120" viewBox="0 0 180 120">
            {/* Main blue housing */}
            <rect x="10" y="10" width="160" height="100" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Touch screen display */}
            <rect x="25" y="20" width="130" height="70" fill="#1a1a1a" rx="4" />
            <rect x="30" y="25" width="120" height="60" fill="#2a2a2a" rx="2" />

            {/* Screen content - Dashboard */}
            <text x="90" y="38" textAnchor="middle" className="fill-cyan-400 text-xs font-bold">CERBO GX</text>
            <line x1="40" y1="45" x2="140" y2="45" stroke="hsl(var(--border))" strokeWidth="1" />

            {/* Status indicators on screen */}
            <circle cx="50" cy="58" r="6" fill="#00ff00" />
            <text x="65" y="61" className="fill-white text-[9px]">Inverter</text>

            <circle cx="50" cy="72" r="6" fill="#00ff00" />
            <text x="65" y="75" className="fill-white text-[9px]">Solar</text>

            {/* Connection ports on side */}
            <rect x="160" y="30" width="8" height="6" fill="#333" />
            <rect x="160" y="45" width="8" height="6" fill="#333" />
            <rect x="160" y="60" width="8" height="6" fill="#333" />
            <rect x="160" y="75" width="8" height="6" fill="#333" />

            {/* Branding */}
            <text x="90" y="103" textAnchor="middle" className="fill-white text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "bmv":
        return (
          <svg width="140" height="140" viewBox="0 0 140 140">
            {/* Main blue housing */}
            <rect x="10" y="15" width="120" height="110" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* LCD Display */}
            <rect x="20" y="25" width="100" height="55" fill="#2a4a5a" rx="3" />
            <rect x="23" y="28" width="94" height="49" fill="#3d6d7a" rx="2" />

            {/* Display readings */}
            <text x="70" y="42" textAnchor="middle" className="fill-cyan-300 text-sm font-mono font-bold">12.8V</text>
            <text x="70" y="57" textAnchor="middle" className="fill-cyan-300 text-xs font-mono">8.1A</text>
            <text x="70" y="70" textAnchor="middle" className="fill-cyan-300 text-xs font-mono">103W</text>

            {/* Product label */}
            <text x="70" y="95" textAnchor="middle" className="fill-white text-xs font-bold">BMV-712</text>
            <text x="70" y="107" textAnchor="middle" className="fill-white text-[9px]">SMART</text>

            {/* Control buttons */}
            <circle cx="35" cy="115" r="6" fill="#1a1a1a" stroke="white" strokeWidth="1" />
            <text x="35" y="117" textAnchor="middle" className="fill-white text-[7px]">◀</text>

            <circle cx="70" cy="115" r="6" fill="#1a1a1a" stroke="white" strokeWidth="1" />
            <text x="70" y="117" textAnchor="middle" className="fill-white text-[7px]">✓</text>

            <circle cx="105" cy="115" r="6" fill="#1a1a1a" stroke="white" strokeWidth="1" />
            <text x="105" y="117" textAnchor="middle" className="fill-white text-[7px]">▶</text>

            {/* Connection terminal */}
            <rect x="125" y="55" width="10" height="8" fill="hsl(var(--background))" stroke="white" strokeWidth="1" />
          </svg>
        );

      case "smartshunt":
        return (
          <svg width="140" height="130" viewBox="0 0 140 130">
            {/* Main blue housing */}
            <rect x="10" y="15" width="120" height="100" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Product label */}
            <text x="70" y="32" textAnchor="middle" className="fill-white text-xs font-bold">SmartShunt</text>
            <text x="70" y="45" textAnchor="middle" className="fill-white text-[10px] opacity-90">500A/50mV</text>

            {/* LED indicator */}
            <circle cx="70" cy="60" r="5" fill="#00ff00" className="opacity-80" />
            <text x="70" y="73" textAnchor="middle" className="fill-white text-[8px]">BLUETOOTH</text>

            {/* Shunt bar representation */}
            <rect x="20" y="82" width="100" height="18" fill="#1a1a1a" stroke="white" strokeWidth="1" rx="2" />
            <line x1="30" y1="91" x2="110" y2="91" stroke="hsl(var(--wire-negative))" strokeWidth="3" />

            {/* Terminal labels */}
            <text x="20" y="112" textAnchor="start" className="fill-white text-[7px]">BATT-</text>
            <text x="70" y="112" textAnchor="middle" className="fill-white text-[7px]">SYS-</text>
            <text x="120" y="112" textAnchor="end" className="fill-white text-[7px]">DATA</text>

            {/* Victron branding */}
            <text x="70" y="125" textAnchor="middle" className="fill-white text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "busbar-positive":
      case "busbar-negative": {
        const isPositive = type === "busbar-positive";
        const barColor = isPositive ? "hsl(var(--wire-positive))" : "hsl(var(--wire-negative))";
        const barStroke = isPositive ? "#7f1d1d" : "#000000";
        const screws = [40, 60, 80, 100, 120, 140];
        const lynx = !!properties.lynxStyle;

        if (lynx) {
          // Victron Lynx-style distributor: blue module with fused slots.
          return (
            <svg width="200" height="60" viewBox="0 0 200 60">
              <rect x="10" y="12" width="180" height="38" rx="6" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" />
              <text x="100" y="23" textAnchor="middle" className="fill-white text-[9px] font-bold">LYNX {isPositive ? "+" : "−"}</text>
              {screws.map((x, i) => (
                <g key={i}>
                  {/* fuse slot */}
                  <rect x={x - 6} y="28" width="12" height="16" rx="2" fill="#0a1a2e" stroke="hsl(var(--victron-blue-light))" strokeWidth="0.5" />
                  {/* connection point at terminal center (y=30) */}
                  <circle cx={x} cy="30" r="3.5" fill={barColor} stroke="#ffffff" strokeWidth="1" />
                </g>
              ))}
            </svg>
          );
        }

        // Thin colored bar with connection points at the vertical center, so
        // wires can exit cleanly upward or downward.
        return (
          <svg width="200" height="60" viewBox="0 0 200 60">
            <rect x="10" y="24" width="180" height="12" rx="6" fill={barColor} stroke={barStroke} strokeWidth="1.5" />
            {/* small polarity marker */}
            <text x="20" y="34" textAnchor="middle" className="fill-white text-[10px] font-bold">{isPositive ? "+" : "−"}</text>
            {screws.map((x, i) => (
              <circle key={i} cx={x} cy="30" r="3.5" fill="#ffffff" stroke={barStroke} strokeWidth="1" />
            ))}
          </svg>
        );
      }

      case "battery": {
        const batteryType = properties.batteryType || 'LiFePO4';
        const voltage = properties.voltage || 12;
        const capacity = properties.capacity || 200;
        const wattHours = voltage * capacity;
        
        // Color scheme based on battery type
        const isLithium = batteryType === 'LiFePO4' || batteryType === 'Lithium';
        const casingColor = isLithium ? '#1e3a5f' : '#1a1a2e';
        const casingStroke = isLithium ? '#2a5a8f' : '#2a2a3e';
        const typeColor = isLithium ? '#4ade80' : '#9ca3af';
        
        return (
          <svg width="160" height="110" viewBox="0 0 160 110">
            {/* Battery casing */}
            <rect x="20" y="25" width="120" height="70" fill={casingColor} stroke={casingStroke} strokeWidth="2" rx="6" />

            {/* Terminal posts */}
            <rect x="140" y="48" width="12" height="24" fill={casingColor} stroke={casingStroke} strokeWidth="2" />

            {/* Battery label */}
            <text x="80" y="15" textAnchor="middle" className="fill-foreground text-sm font-bold">{name || 'Battery Bank'}</text>
            <text x="80" y="48" textAnchor="middle" style={{ fill: typeColor }} className="text-xs font-medium">{batteryType}</text>
            <text x="80" y="63" textAnchor="middle" className="fill-gray-200 text-sm font-bold">{voltage}V {capacity}Ah</text>
            <text x="80" y="78" textAnchor="middle" className="fill-gray-400 text-[10px]">{wattHours}Wh</text>

            {/* Lithium indicator for LiFePO4 */}
            {isLithium && (
              <g>
                <rect x="25" y="82" width="30" height="10" fill="#22c55e" opacity="0.3" rx="2" />
                <text x="40" y="90" textAnchor="middle" className="fill-green-400 text-[7px] font-bold">BMS</text>
              </g>
            )}

            {/* Warning symbols */}
            <path d="M 60 85 L 65 75 L 70 85 Z" fill="orange" stroke="orange" strokeWidth="1" />
            <text x="62" y="83" className="fill-black text-[8px] font-bold">!</text>

            {/* Terminal indicators */}
            <circle cx="10" cy="60" r="6" fill="hsl(var(--wire-negative))" stroke="hsl(var(--foreground))" strokeWidth="1" />
            <text x="10" y="63" textAnchor="middle" className="fill-white text-xs font-bold">−</text>

            <circle cx="150" cy="60" r="6" fill="hsl(var(--wire-positive))" stroke="hsl(var(--foreground))" strokeWidth="1" />
            <text x="150" y="63" textAnchor="middle" className="fill-white text-xs font-bold">+</text>
          </svg>
        );
      }

      case "solar-panel": {
        const watts = properties.watts || properties.power || 300;
        const voltage = properties.voltage || 12;
        const panelType = properties.panelType || "Monocrystalline";
        return (
          <svg width="140" height="120" viewBox="0 0 140 120">
            {/* Panel frame */}
            <rect x="15" y="20" width="110" height="75" fill="#1a1a3a" stroke="#2a2a4a" strokeWidth="3" rx="4" />

            {/* Solar cells grid */}
            <rect x="20" y="25" width="100" height="65" fill="#0a0a2a" />

            {/* Grid pattern for cells */}
            <line x1="20" y1="42" x2="120" y2="42" stroke="#2a2a4a" strokeWidth="1" />
            <line x1="20" y1="57" x2="120" y2="57" stroke="#2a2a4a" strokeWidth="1" />
            <line x1="20" y1="73" x2="120" y2="73" stroke="#2a2a4a" strokeWidth="1" />
            <line x1="45" y1="25" x2="45" y2="90" stroke="#2a2a4a" strokeWidth="1" />
            <line x1="70" y1="25" x2="70" y2="90" stroke="#2a2a4a" strokeWidth="1" />
            <line x1="95" y1="25" x2="95" y2="90" stroke="#2a2a4a" strokeWidth="1" />

            {/* Solar reflection effect */}
            <rect x="25" y="30" width="15" height="15" fill="url(#solarGradient)" opacity="0.3" />

            {/* Power and voltage display */}
            <rect x="25" y="50" width="90" height="20" fill="#0a0a1a" rx="2" />
            <text x="70" y="60" textAnchor="middle" className="fill-green-400 text-[10px] font-mono font-bold">{watts}W</text>
            <text x="70" y="68" textAnchor="middle" className="fill-gray-400 text-[8px]">{voltage}V</text>

            {/* Label */}
            <text x="70" y="13" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'Solar Panel'}</text>
            <text x="70" y="107" textAnchor="middle" className="fill-foreground text-[10px]">{panelType}</text>

            {/* Junction box */}
            <rect x="60" y="95" width="20" height="10" fill="#2a2a2a" stroke="#3a3a3a" strokeWidth="1" />

            {/* Gradient definition */}
            <defs>
              <linearGradient id="solarGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" style={{ stopColor: 'white', stopOpacity: 0.8 }} />
                <stop offset="100%" style={{ stopColor: 'transparent', stopOpacity: 0 }} />
              </linearGradient>
            </defs>
          </svg>
        );
      }

      case "ac-load": {
        const watts = properties.watts || properties.power || 0;
        const acVoltage = properties.acVoltage || properties.voltage || 120;
        const current = watts > 0 && acVoltage > 0 ? (watts / acVoltage).toFixed(1) : 0;
        return (
          <svg width="120" height="100" viewBox="0 0 120 100">
            {/* Generic AC appliance icon */}
            <rect x="20" y="25" width="80" height="55" fill="#3a3a3a" stroke="#4a4a4a" strokeWidth="2" rx="6" />

            {/* Power symbol */}
            <circle cx="60" cy="52" r="18" fill="none" stroke="white" strokeWidth="3" />
            <line x1="60" y1="40" x2="60" y2="60" stroke="white" strokeWidth="3" />

            {/* Power and voltage display */}
            {watts > 0 && (
              <rect x="25" y="40" width="70" height="18" fill="#0a0a1a" rx="2" />
            )}
            {watts > 0 && (
              <text x="60" y="50" textAnchor="middle" className="fill-yellow-400 text-[9px] font-mono font-bold">{watts}W</text>
            )}
            {watts > 0 && (
              <text x="60" y="57" textAnchor="middle" className="fill-gray-400 text-[8px]">{acVoltage}V AC</text>
            )}

            {/* Connection */}
            <rect x="10" y="48" width="15" height="8" fill="hsl(var(--background))" stroke="hsl(var(--foreground))" strokeWidth="2" />

            <text x="60" y="17" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'AC Load'}</text>
            {watts > 0 ? (
              <text x="60" y="93" textAnchor="middle" className="fill-foreground text-[10px]">{current}A @ {acVoltage}V AC</text>
            ) : (
              <text x="60" y="93" textAnchor="middle" className="fill-foreground text-[10px]">{acVoltage}V AC Appliances</text>
            )}
          </svg>
        );
      }

      case "dc-load": {
        const watts = properties.watts || properties.power || 0;
        const voltage = properties.voltage || 12;
        const current = watts > 0 && voltage > 0 ? (watts / voltage).toFixed(1) : 0;
        return (
          <svg width="120" height="100" viewBox="0 0 120 100">
            {/* Generic DC device */}
            <rect x="20" y="25" width="80" height="55" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* DC symbol */}
            <line x1="45" y1="52" x2="75" y2="52" stroke="white" strokeWidth="3" />
            <line x1="45" y1="45" x2="45" y2="59" stroke="white" strokeWidth="2" />
            <line x1="75" y1="45" x2="75" y2="59" stroke="white" strokeWidth="2" />

            {/* Power and voltage display */}
            {watts > 0 && (
              <rect x="25" y="40" width="70" height="18" fill="#0a0a1a" rx="2" />
            )}
            {watts > 0 && (
              <text x="60" y="50" textAnchor="middle" className="fill-cyan-400 text-[9px] font-mono font-bold">{watts}W</text>
            )}
            {watts > 0 && (
              <text x="60" y="57" textAnchor="middle" className="fill-gray-400 text-[8px]">{voltage}V DC</text>
            )}

            {/* Connection */}
            <rect x="10" y="48" width="15" height="8" fill="hsl(var(--background))" stroke="hsl(var(--foreground))" strokeWidth="2" />

            <text x="60" y="17" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'DC Load'}</text>
            {watts > 0 ? (
              <text x="60" y="93" textAnchor="middle" className="fill-foreground text-[10px]">{current}A @ {voltage}V DC</text>
            ) : (
              <text x="60" y="93" textAnchor="middle" className="fill-foreground text-[10px]">{voltage}V DC Devices</text>
            )}
          </svg>
        );
      }

      case "fuse": {
        const fuseType = getFuseType({ properties });
        const spec = FUSE_TYPES[fuseType];
        const fuseRating = properties.fuseRating || properties.amps || spec.ratings[0];
        // Blade fuses are colour-coded by rating; the rest share a holder look
        const bodyFill = fuseType === "blade" ? "#4a3a1e" : "#1e3a5f";
        const bodyStroke = fuseType === "blade" ? "#8f7a2a" : "#2a5a8f";
        return (
          <svg width="80" height="60" viewBox="0 0 80 60">
            {/* Fuse holder body */}
            <rect x="10" y="15" width="60" height="30" fill={bodyFill} stroke={bodyStroke} strokeWidth="2" rx="4" />

            {/* Fuse element window */}
            <rect x="25" y="20" width="30" height="20" fill="#0a1a2e" rx="2" />

            {/* Family + rating */}
            <text x="40" y="28" textAnchor="middle" className="fill-cyan-400 text-[7px] font-bold">{spec.label.split(" ")[0].toUpperCase()}</text>
            <text x="40" y="37" textAnchor="middle" className="fill-white text-[9px] font-bold">{fuseRating}A</text>

            {/* Connection terminals */}
            <circle cx="10" cy="30" r="4" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" />
            <circle cx="70" cy="30" r="4" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" />

            {/* Label */}
            <text x="40" y="8" textAnchor="middle" className="fill-foreground text-[9px] font-bold">FUSE</text>
            <text x="40" y="55" textAnchor="middle" className="fill-muted-foreground text-[7px]">{(spec.interruptCapacity / 1000)}kAIC</text>
          </svg>
        );
      }

      case "dc-breaker": {
        const breakerAmps = properties.amps || properties.rating || 50;
        return (
          <svg width="80" height="80" viewBox="0 0 80 80">
            {/* Breaker body */}
            <rect x="12" y="12" width="56" height="56" fill="#2a2a3a" stroke="#4a4a5a" strokeWidth="2" rx="4" />

            {/* Toggle lever */}
            <rect x="32" y="20" width="16" height="26" fill="#d0d0d0" stroke="#909090" strokeWidth="1" rx="3" />
            <rect x="34" y="22" width="12" height="10" fill="#e74c3c" rx="2" />

            {/* Rating readout */}
            <rect x="18" y="50" width="44" height="14" fill="#0a1a2e" rx="2" />
            <text x="40" y="60" textAnchor="middle" className="fill-white text-[9px] font-bold">{breakerAmps}A</text>

            {/* Connection terminals */}
            <circle cx="12" cy="40" r="4" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" />
            <circle cx="68" cy="40" r="4" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" />

            <text x="40" y="8" textAnchor="middle" className="fill-foreground text-[8px] font-bold">DC BREAKER</text>
          </svg>
        );
      }

      case "ac-breaker": {
        const acBreakerAmps = properties.amps || properties.rating || 30;
        const poles = properties.poles || 2;
        return (
          <svg width="100" height="100" viewBox="0 0 100 100">
            {/* Breaker body */}
            <rect x="15" y="12" width="70" height="76" fill="#2a2a3a" stroke="#4a4a5a" strokeWidth="2" rx="4" />

            {/* Pole levers */}
            {Array.from({ length: Math.min(poles, 2) }).map((_, i) => (
              <g key={i}>
                <rect x={poles > 1 ? 30 + i * 22 : 42} y="24" width="14" height="24" fill="#d0d0d0" stroke="#909090" strokeWidth="1" rx="3" />
                <rect x={poles > 1 ? 32 + i * 22 : 44} y="26" width="10" height="9" fill="#e74c3c" rx="2" />
              </g>
            ))}

            {/* Rating readout */}
            <rect x="24" y="56" width="52" height="16" fill="#0a1a2e" rx="2" />
            <text x="50" y="68" textAnchor="middle" className="fill-white text-[9px] font-bold">{acBreakerAmps}A</text>

            <text x="50" y="82" textAnchor="middle" className="fill-muted-foreground text-[7px]">{poles}-pole AC</text>
            <text x="50" y="8" textAnchor="middle" className="fill-foreground text-[8px] font-bold">AC BREAKER</text>
          </svg>
        );
      }

      case "switch":
        return (
          <svg width="80" height="80" viewBox="0 0 80 80">
            {/* Switch base */}
            <rect x="10" y="10" width="60" height="60" fill="#cc0000" stroke="#990000" strokeWidth="2" rx="8" />

            {/* Rotary knob */}
            <circle cx="40" cy="40" r="20" fill="#aa0000" stroke="#880000" strokeWidth="2" />
            <rect x="36" y="25" width="8" height="30" fill="#ffcccc" rx="2" />

            {/* Labels */}
            <text x="40" y="65" textAnchor="middle" className="fill-white text-[8px] font-bold">ON</text>
            <text x="40" y="25" textAnchor="middle" className="fill-white text-[8px] font-bold">OFF</text>
            <text x="40" y="78" textAnchor="middle" className="fill-foreground text-[9px] font-bold">SWITCH</text>
          </svg>
        );

      case "ac-panel":
        return (
          <svg width="180" height="220" viewBox="0 0 180 220">
            <rect x="0" y="0" width="180" height="220" rx="4" fill="hsl(var(--card))" stroke="hsl(var(--border))" strokeWidth="2" />
            <rect x="0" y="0" width="180" height="30" rx="4" fill="hsl(var(--muted))" />
            <text x="90" y="20" textAnchor="middle" className="fill-foreground text-xs font-bold">AC DISTRIBUTION</text>

            {/* Breakers */}
            <rect x="20" y="40" width="120" height="20" rx="2" fill="hsl(var(--background))" stroke="hsl(var(--border))" />
            <rect x="25" y="45" width="30" height="10" rx="1" fill="hsl(var(--primary))" />
            <text x="65" y="55" className="fill-foreground text-[10px]">Load 1</text>

            <rect x="20" y="120" width="120" height="20" rx="2" fill="hsl(var(--background))" stroke="hsl(var(--border))" />
            <rect x="25" y="125" width="30" height="10" rx="1" fill="hsl(var(--primary))" />
            <text x="65" y="135" className="fill-foreground text-[10px]">Load 2</text>

            {/* Main Input Area */}
            <rect x="10" y="180" width="160" height="30" rx="2" fill="hsl(var(--muted))" opacity="0.3" />
            <text x="90" y="198" textAnchor="middle" className="fill-muted-foreground text-[10px]">MAIN INPUT</text>
          </svg>
        );
      case "dc-panel":
        return (
          <svg width="160" height="240" viewBox="0 0 160 240">
            <rect x="0" y="0" width="160" height="240" rx="4" fill="hsl(var(--card))" stroke="hsl(var(--border))" strokeWidth="2" />
            <rect x="0" y="0" width="160" height="30" rx="4" fill="hsl(var(--muted))" />
            <text x="80" y="20" textAnchor="middle" className="fill-foreground text-xs font-bold">DC DISTRIBUTION</text>

            {/* Fuses/Breakers */}
            {[0, 1, 2].map((i) => (
              <g key={i} transform={`translate(20, ${40 + i * 60})`}>
                <rect x="0" y="0" width="100" height="40" rx="2" fill="hsl(var(--background))" stroke="hsl(var(--border))" />
                <circle cx="20" cy="20" r="8" fill="hsl(var(--destructive))" opacity="0.2" />
                <text x="40" y="25" className="fill-foreground text-[10px]">Load {i + 1}</text>
              </g>
            ))}

            {/* Main Input Area */}
            <rect x="10" y="210" width="140" height="20" rx="2" fill="hsl(var(--muted))" opacity="0.3" />
            <text x="80" y="223" textAnchor="middle" className="fill-muted-foreground text-[10px]">MAIN INPUT</text>
          </svg>
        );
      case "orion-dc-dc": {
        const orionAmps = properties.amps || 30;
        return (
          <svg width="160" height="120" viewBox="0 0 160 120">
            {/* Main blue housing */}
            <rect x="10" y="15" width="140" height="90" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Top label area */}
            <rect x="20" y="22" width="120" height="28" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="80" y="34" textAnchor="middle" className="fill-white text-[10px] font-bold">Orion-Tr Smart</text>
            <text x="80" y="45" textAnchor="middle" className="fill-white text-[9px]">DC-DC Charger</text>

            {/* LED indicators */}
            <circle cx="30" cy="62" r="4" fill="#00ff00" className="opacity-80" />
            <circle cx="45" cy="62" r="4" fill="#0088ff" className="opacity-80" />
            
            {/* Current display */}
            <rect x="60" y="55" width="80" height="20" fill="#0a1a2e" rx="3" />
            <text x="100" y="68" textAnchor="middle" className="fill-cyan-300 text-xs font-mono">{orionAmps}A</text>

            {/* Direction arrow */}
            <text x="80" y="88" textAnchor="middle" className="fill-white text-sm">→</text>
            <text x="30" y="92" textAnchor="middle" className="fill-white text-[8px]">IN</text>
            <text x="130" y="92" textAnchor="middle" className="fill-white text-[8px]">OUT</text>

            {/* Victron branding */}
            <text x="80" y="112" textAnchor="middle" className="fill-foreground text-[8px] opacity-70">victron energy</text>
          </svg>
        );
      }

      case "battery-balancer":
        return (
          <svg width="150" height="120" viewBox="0 0 150 120">
            <rect x="10" y="12" width="130" height="96" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />
            <rect x="22" y="20" width="106" height="26" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="75" y="32" textAnchor="middle" className="fill-white text-[10px] font-bold">Victron</text>
            <text x="75" y="43" textAnchor="middle" className="fill-white text-[9px]">Battery Balancer</text>
            <rect x="35" y="55" width="80" height="30" fill="#0a1a2e" rx="3" />
            <text x="75" y="68" textAnchor="middle" className="fill-cyan-300 text-[10px] font-mono">24V SERIES</text>
            <text x="75" y="80" textAnchor="middle" className="fill-gray-300 text-[8px]">12V + 12V</text>
            <circle cx="32" cy="92" r="4" fill="#00ff00" className="opacity-80" />
            <text x="44" y="95" className="fill-white text-[8px]">BALANCE</text>
            <text x="75" y="116" textAnchor="middle" className="fill-foreground text-[8px] opacity-70">victron energy</text>
          </svg>
        );

      case "phoenix-inverter": {
        const phoenixWatts = properties.watts || 1200;
        const kw = phoenixWatts >= 1000 ? `${(phoenixWatts / 1000).toFixed(1)}kW` : `${phoenixWatts}W`;
        return (
          <svg width="160" height="130" viewBox="0 0 160 130">
            {/* Main blue housing */}
            <rect x="10" y="15" width="140" height="100" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Top label area */}
            <rect x="20" y="22" width="120" height="30" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="80" y="34" textAnchor="middle" className="fill-white text-xs font-bold">Phoenix</text>
            <text x="80" y="46" textAnchor="middle" className="fill-white text-[10px]">Inverter {kw}</text>

            {/* LED indicators */}
            <circle cx="30" cy="68" r="4" fill="#00ff00" className="opacity-80" />
            <text x="45" y="70" className="fill-white text-[8px]">ON</text>
            <circle cx="30" cy="82" r="4" fill="#ffaa00" className="opacity-50" />
            <text x="45" y="84" className="fill-white text-[8px]">ECO</text>

            {/* Power display */}
            <rect x="70" y="60" width="70" height="28" fill="#0a1a2e" rx="3" />
            <text x="105" y="72" textAnchor="middle" className="fill-green-400 text-[10px] font-mono">{phoenixWatts}W</text>
            <text x="105" y="83" textAnchor="middle" className="fill-gray-400 text-[7px]">PURE SINE</text>

            {/* DC/AC labels */}
            <text x="20" y="102" className="fill-white text-[8px] font-bold">DC IN</text>
            <text x="115" y="102" className="fill-white text-[8px] font-bold">AC OUT</text>

            {/* Victron branding */}
            <text x="80" y="122" textAnchor="middle" className="fill-foreground text-[8px] opacity-70">victron energy</text>
          </svg>
        );
      }

      case "lynx-class-t-power-in":
      case "lynx-distributor":
        return (
          <svg width="220" height="100" viewBox="0 0 220 100">
            {/* Main housing */}
            <rect x="5" y="10" width="210" height="80" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* Top label */}
            <rect x="15" y="15" width="190" height="22" fill="hsl(var(--victron-blue))" rx="3" />
            <text x="110" y="30" textAnchor="middle" className="fill-white text-xs font-bold">{type === 'lynx-class-t-power-in' ? 'LYNX CLASS-T POWER IN' : 'LYNX DISTRIBUTOR'}</text>

            {/* Busbar visualization */}
            <rect x="15" y="42" width="190" height="12" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" rx="2" />
            <rect x="17" y="44" width="186" height="3" fill="#d4a574" opacity="0.5" />

            {/* Fuse slots */}
            {(type === 'lynx-class-t-power-in' ? [60,100] : [60, 100, 140, 180]).map((x, i) => (
              <g key={i}>
                <rect x={x - 15} y="58" width="30" height="25" fill="#1a1a1a" stroke="#333" strokeWidth="1" rx="2" />
                <rect x={x - 10} y="62" width="20" height="10" fill="#333" rx="1" />
                <text x={x} y="80" textAnchor="middle" className="fill-gray-400 text-[7px]">F{i + 1}</text>
              </g>
            ))}

            {/* Input label */}
            <text x="25" y="75" textAnchor="middle" className="fill-gray-400 text-[8px]">BUS</text>

            {/* Victron branding */}
            <text x="110" y="96" textAnchor="middle" className="fill-foreground text-[7px] opacity-70">victron energy</text>
          </svg>
        );

      case "lynx-power-in":
        return (
          <svg width="220" height="100" viewBox="0 0 220 100">
            {/* Main housing */}
            <rect x="5" y="10" width="210" height="80" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* Top label */}
            <rect x="15" y="15" width="190" height="22" fill="hsl(var(--victron-blue))" rx="3" />
            <text x="110" y="30" textAnchor="middle" className="fill-white text-xs font-bold">LYNX POWER IN</text>

            {/* Positive busbar */}
            <rect x="15" y="42" width="190" height="10" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" rx="2" />
            <rect x="17" y="44" width="186" height="2" fill="#d4a574" opacity="0.5" />
            <text x="10" y="50" textAnchor="middle" className="fill-red-400 text-[8px] font-bold">+</text>

            {/* Negative busbar */}
            <rect x="15" y="58" width="190" height="10" fill="#8a8a8a" stroke="#666" strokeWidth="1" rx="2" />
            <text x="10" y="66" textAnchor="middle" className="fill-gray-300 text-[8px] font-bold">-</text>

            {/* Connection studs */}
            {[60, 100, 140, 180].map((x, i) => (
              <g key={i}>
                <circle cx={x} cy="47" r="4" fill="#1a1a1a" stroke="#555" strokeWidth="1" />
                <circle cx={x} cy="63" r="4" fill="#1a1a1a" stroke="#555" strokeWidth="1" />
              </g>
            ))}

            <text x="110" y="82" textAnchor="middle" className="fill-gray-400 text-[7px]">4x UNFUSED PAIRS - 1000A</text>
            <text x="110" y="96" textAnchor="middle" className="fill-foreground text-[7px] opacity-70">victron energy</text>
          </svg>
        );

      case "lynx-shunt":
        return (
          <svg width="220" height="120" viewBox="0 0 220 120">
            {/* Main housing */}
            <rect x="5" y="10" width="210" height="100" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* Top label */}
            <rect x="15" y="15" width="190" height="22" fill="hsl(var(--victron-blue))" rx="3" />
            <text x="110" y="30" textAnchor="middle" className="fill-white text-xs font-bold">LYNX SHUNT VE.Can</text>

            {/* Positive bar with main fuse holder */}
            <rect x="15" y="42" width="190" height="10" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" rx="2" />
            <rect x="95" y="39" width="30" height="16" fill="#1a1a1a" stroke="#c0392b" strokeWidth="1.5" rx="2" />
            <text x="110" y="51" textAnchor="middle" className="fill-red-400 text-[7px] font-bold">FUSE</text>

            {/* Negative bar with shunt element */}
            <rect x="15" y="60" width="190" height="10" fill="#8a8a8a" stroke="#666" strokeWidth="1" rx="2" />
            <rect x="95" y="57" width="30" height="16" fill="#3a3a3a" stroke="#888" strokeWidth="1.5" rx="2" />
            <text x="110" y="69" textAnchor="middle" className="fill-gray-200 text-[7px] font-bold">SHUNT</text>

            {/* Measurement readout */}
            <rect x="60" y="78" width="100" height="18" fill="#1a1a1a" stroke="#333" strokeWidth="1" rx="2" />
            <text x="110" y="91" textAnchor="middle" className="fill-green-400 text-[8px] font-mono">1000A MONITOR</text>

            <text x="110" y="106" textAnchor="middle" className="fill-foreground text-[7px] opacity-70">victron energy</text>
          </svg>
        );

      case "lynx-smart-bms": {
        const bmsAmps = properties.amps || properties.maxCurrent || 500;
        return (
          <svg width="220" height="140" viewBox="0 0 220 140">
            {/* Main housing */}
            <rect x="5" y="10" width="210" height="120" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* Top label */}
            <rect x="15" y="15" width="190" height="22" fill="hsl(var(--victron-blue))" rx="3" />
            <text x="110" y="30" textAnchor="middle" className="fill-white text-xs font-bold">LYNX SMART BMS</text>

            {/* Positive bar */}
            <rect x="15" y="42" width="190" height="10" fill="#b87333" stroke="#8b5a2b" strokeWidth="1" rx="2" />

            {/* Negative bar with contactor + shunt */}
            <rect x="15" y="60" width="190" height="10" fill="#8a8a8a" stroke="#666" strokeWidth="1" rx="2" />
            <rect x="70" y="57" width="34" height="16" fill="#3a3a3a" stroke="#888" strokeWidth="1.5" rx="2" />
            <text x="87" y="69" textAnchor="middle" className="fill-gray-200 text-[7px] font-bold">SHUNT</text>
            <rect x="116" y="57" width="40" height="16" fill="#1a1a1a" stroke="#e67e22" strokeWidth="1.5" rx="2" />
            <text x="136" y="69" textAnchor="middle" className="fill-orange-400 text-[7px] font-bold">CONTACT</text>

            {/* BMS status readout */}
            <rect x="45" y="80" width="130" height="30" fill="#1a1a1a" stroke="#333" strokeWidth="1" rx="2" />
            <text x="110" y="92" textAnchor="middle" className="fill-green-400 text-[8px] font-mono">{bmsAmps}A BMS</text>
            <text x="110" y="104" textAnchor="middle" className="fill-gray-400 text-[7px]">pre-alarm + ATC/ATD</text>

            <text x="110" y="126" textAnchor="middle" className="fill-foreground text-[7px] opacity-70">victron energy</text>
          </svg>
        );
      }

      case "battery-protect": {
        const bpAmps = properties.amps || 100;
        return (
          <svg width="120" height="100" viewBox="0 0 120 100">
            {/* Main blue housing */}
            <rect x="10" y="15" width="100" height="70" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="6" />

            {/* Label */}
            <text x="60" y="30" textAnchor="middle" className="fill-white text-[9px] font-bold">Battery Protect</text>
            <text x="60" y="42" textAnchor="middle" className="fill-white text-[10px]">{bpAmps}A</text>

            {/* LED indicator */}
            <circle cx="60" cy="55" r="5" fill="#00ff00" className="opacity-80" />

            {/* Status text */}
            <text x="60" y="70" textAnchor="middle" className="fill-white text-[8px]">ACTIVE</text>

            {/* Direction arrow */}
            <text x="60" y="82" textAnchor="middle" className="fill-white text-sm">→</text>
            <text x="20" y="82" textAnchor="middle" className="fill-white text-[7px]">IN</text>
            <text x="100" y="82" textAnchor="middle" className="fill-white text-[7px]">OUT</text>

            {/* Victron branding */}
            <text x="60" y="95" textAnchor="middle" className="fill-foreground text-[7px] opacity-70">victron energy</text>
          </svg>
        );
      }

      case "blue-smart-charger": {
        const chargerAmps = properties.amps || 15;
        return (
          <svg width="140" height="120" viewBox="0 0 140 120">
            {/* Main blue housing */}
            <rect x="10" y="15" width="120" height="90" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />

            {/* Top label area */}
            <rect x="20" y="22" width="100" height="28" fill="hsl(var(--victron-blue-light))" rx="4" />
            <text x="70" y="34" textAnchor="middle" className="fill-white text-[9px] font-bold">Blue Smart IP65</text>
            <text x="70" y="45" textAnchor="middle" className="fill-white text-[10px]">Charger {chargerAmps}A</text>

            {/* LED indicator */}
            <circle cx="70" cy="62" r="5" fill="#00ff00" className="opacity-80" />
            <text x="70" y="75" textAnchor="middle" className="fill-white text-[8px]">CHARGING</text>

            {/* AC/DC labels */}
            <text x="25" y="92" textAnchor="middle" className="fill-white text-[8px] font-bold">AC IN</text>
            <text x="115" y="92" textAnchor="middle" className="fill-white text-[8px] font-bold">DC OUT</text>

            {/* Bluetooth icon */}
            <circle cx="110" cy="60" r="8" fill="#0088ff" opacity="0.3" />
            <text x="110" y="63" textAnchor="middle" className="fill-white text-[8px]">B</text>

            {/* Victron branding */}
            <text x="70" y="112" textAnchor="middle" className="fill-foreground text-[8px] opacity-70">victron energy</text>
          </svg>
        );
      }

      case "inverter": {
        const watts = properties.watts || properties.powerRating || 3000;
        const kw = watts >= 1000 ? `${(watts / 1000).toFixed(1)}kW` : `${watts}W`;
        
        return (
          <svg width="160" height="120" viewBox="0 0 160 120">
            {/* Main housing */}
            <rect x="10" y="15" width="140" height="90" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />

            {/* Top panel */}
            <rect x="15" y="20" width="130" height="25" fill="#1a1a2a" rx="3" />
            <text x="80" y="30" textAnchor="middle" className="fill-cyan-400 text-xs font-bold">INVERTER</text>
            <text x="80" y="40" textAnchor="middle" className="fill-white text-[10px]">{kw} Pure Sine</text>

            {/* LED indicators */}
            <circle cx="30" cy="58" r="4" fill="#00ff00" opacity="0.8" />
            <text x="45" y="60" className="fill-gray-400 text-[8px]">ON</text>
            <circle cx="30" cy="72" r="4" fill="#ffaa00" opacity="0.5" />
            <text x="45" y="74" className="fill-gray-400 text-[8px]">FAULT</text>

            {/* DC/AC labels */}
            <rect x="15" y="85" width="50" height="15" fill="#1a1a1a" rx="2" />
            <text x="40" y="95" textAnchor="middle" className="fill-red-400 text-[9px] font-bold">DC IN</text>
            
            <rect x="95" y="85" width="50" height="15" fill="#1a1a1a" rx="2" />
            <text x="120" y="95" textAnchor="middle" className="fill-yellow-400 text-[9px] font-bold">AC OUT</text>

            {/* Power display */}
            <rect x="70" y="52" width="75" height="28" fill="#0a0a1a" rx="3" />
            <text x="107" y="63" textAnchor="middle" className="fill-green-400 text-[10px] font-mono">{watts}W</text>
            <text x="107" y="75" textAnchor="middle" className="fill-gray-400 text-[8px]">RATED</text>

            {/* Label */}
            <text x="80" y="10" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'Inverter'}</text>
          </svg>
        );
      }

      case "shore-power": {
        return (
          <svg width="140" height="100" viewBox="0 0 140 100">
            {/* Shore power outlet icon */}
            <rect x="20" y="20" width="100" height="60" fill="#2a2a3a" stroke="#3a3a4a" strokeWidth="2" rx="6" />
            
            {/* AC plug symbol */}
            <circle cx="50" cy="50" r="8" fill="none" stroke="white" strokeWidth="2" />
            <line x1="50" y1="42" x2="50" y2="58" stroke="white" strokeWidth="2" />
            <line x1="42" y1="50" x2="58" y2="50" stroke="white" strokeWidth="2" />
            
            {/* Voltage display */}
            <text x="100" y="35" textAnchor="middle" className="fill-yellow-400 text-[10px] font-mono font-bold">
              {properties.voltage || 120}V
            </text>
            {properties.maxAmps && (
              <text x="100" y="50" textAnchor="middle" className="fill-gray-400 text-[9px]">
                {properties.maxAmps}A
              </text>
            )}
            
            <text x="70" y="15" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'Shore Power'}</text>
            <text x="70" y="95" textAnchor="middle" className="fill-foreground text-[10px]">AC Power Source</text>
          </svg>
        );
      }

      case "alternator": {
        const altAmps = properties.amps || properties.current || 100;
        const altVoltage = properties.voltage || 12;
        const altWatts = altAmps * altVoltage;
        
        return (
          <svg width="140" height="120" viewBox="0 0 140 120">
            {/* Alternator body - circular like real alternator */}
            <ellipse cx="55" cy="60" rx="45" ry="40" fill="#3a3a4a" stroke="#5a5a6a" strokeWidth="2" />
            
            {/* Pulley groove */}
            <ellipse cx="55" cy="60" rx="20" ry="15" fill="#2a2a3a" stroke="#4a4a5a" strokeWidth="1.5" />
            <ellipse cx="55" cy="60" rx="12" ry="8" fill="#1a1a2a" stroke="#3a3a4a" strokeWidth="1" />
            
            {/* Coil windings representation */}
            <path d="M 30 40 Q 55 35, 80 40" fill="none" stroke="#cd7f32" strokeWidth="3" opacity="0.7" />
            <path d="M 25 60 Q 55 55, 85 60" fill="none" stroke="#cd7f32" strokeWidth="3" opacity="0.7" />
            <path d="M 30 80 Q 55 85, 80 80" fill="none" stroke="#cd7f32" strokeWidth="3" opacity="0.7" />
            
            {/* Output connector block */}
            <rect x="100" y="40" width="30" height="40" fill="#2a2a3a" stroke="#4a4a5a" strokeWidth="1.5" rx="3" />
            <text x="115" y="55" textAnchor="middle" className="fill-red-400 text-[9px] font-bold">B+</text>
            <text x="115" y="72" textAnchor="middle" className="fill-gray-400 text-[9px]">B-</text>
            
            {/* Specs */}
            <text x="55" y="10" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'Alternator'}</text>
            <text x="70" y="105" textAnchor="middle" className="fill-cyan-400 text-[10px] font-bold">{altAmps}A @ {altVoltage}V</text>
            <text x="70" y="115" textAnchor="middle" className="fill-gray-400 text-[9px]">{altWatts}W Output</text>
          </svg>
        );
      }

      case "transfer-switch": {
        const switchType = properties.switchType || 'manual';
        return (
          <svg width="180" height="140" viewBox="0 0 180 140">
            {/* Main switch body */}
            <rect x="30" y="30" width="120" height="80" fill="#3a3a3a" stroke="#4a4a4a" strokeWidth="2" rx="4" />
            
            {/* Switch lever */}
            <line x1="90" y1="50" x2={switchType === 'automatic' ? "120" : "110"} y2="70" stroke="white" strokeWidth="3" strokeLinecap="round" />
            <circle cx={switchType === 'automatic' ? "120" : "110"} cy="70" r="5" fill="white" />
            
            {/* Source labels updated for new layout (S1 Top, S2 Left, OUT Right) */}
            <text x="90" y="45" textAnchor="middle" className="fill-foreground text-[9px]">S1 (Primary)</text>
            <text x="45" y="75" textAnchor="middle" className="fill-foreground text-[9px]">S2</text>
            <text x="135" y="75" textAnchor="middle" className="fill-foreground text-[9px]">OUT</text>
            
            {/* Type indicator */}
            <text x="90" y="118" textAnchor="middle" className="fill-foreground text-[9px] capitalize">{switchType}</text>
            <text x="90" y="130" textAnchor="middle" className="fill-foreground text-xs font-semibold">{name || 'Transfer Switch'}</text>
          </svg>
        );
      }

      case "custom": {
        const subtitle = (properties.subtitle as string) || "";
        // Definitions built with the Custom Component Editor snapshot their
        // own terminal list + dimensions into properties at placement time
        // (see docs/custom-components-design.md). Older "quick add" custom
        // parts (no snapshot) keep the original fixed 4-terminal IN/OUT box.
        const hasSnapshot = Array.isArray(properties.terminals) && properties.terminals.length > 0;

        if (!hasSnapshot) {
          return (
            <svg width="160" height="120" viewBox="0 0 160 120">
              {/* Dashed housing to signal a user-defined component */}
              <rect x="10" y="15" width="140" height="90" fill="hsl(var(--card))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" strokeDasharray="6 3" rx="8" />
              <text x="80" y="55" textAnchor="middle" className="fill-foreground text-sm font-semibold">{name || "Custom"}</text>
              <text x="80" y="72" textAnchor="middle" className="fill-muted-foreground text-[9px]">{subtitle || "Custom Component"}</text>
              {/* Terminal hints */}
              <text x="18" y="44" className="fill-muted-foreground text-[7px]">IN</text>
              <text x="130" y="44" className="fill-muted-foreground text-[7px]">OUT</text>
            </svg>
          );
        }

        // Drawn at the natural (unrotated) size, like every other case in
        // this switch - the .component-artwork wrapper below is what turns
        // it, once. Using the rotated dims here would rotate this box twice.
        const w = baseDims.width;
        const h = baseDims.height;
        const bodyColor = (properties.appearance as { bodyColor?: string } | undefined)?.bodyColor;
        const labelY = subtitle ? h / 2 - 6 : h / 2;
        // The colour presets are all dark, so switch to white text on them the
        // way the built-in victron-blue components do. The default (unset)
        // body is themed card colour and needs the themed foreground instead.
        const titleFill = bodyColor ? "fill-white" : "fill-foreground";
        const subFill = bodyColor ? "fill-white/70" : "fill-muted-foreground";

        return (
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
            <rect
              x="4" y="4"
              width={Math.max(0, w - 8)} height={Math.max(0, h - 8)}
              fill={bodyColor || "hsl(var(--card))"}
              stroke="hsl(var(--victron-blue-light))"
              strokeWidth="2"
              strokeDasharray="6 3"
              rx="8"
            />
            <text x={w / 2} y={labelY} textAnchor="middle" className={`${titleFill} text-sm font-semibold`}>{name || "Custom"}</text>
            {subtitle && (
              <text x={w / 2} y={h / 2 + 10} textAnchor="middle" className={`${subFill} text-[9px]`}>{subtitle}</text>
            )}
            {/* Terminal labels. Built-in components hard-code these into their
                own artwork; a custom part's terminals are author-defined, so
                draw them from the snapshot - otherwise a multi-terminal part
                is just a row of unlabelled dots. Offset inward from the edge
                so the text sits inside the body, clear of the terminal dot. */}
            {(properties.terminals as Terminal[]).map((t) => {
              const inset = 11;
              const pos = {
                left: { x: t.x + inset, y: t.y + 3, anchor: "start" as const },
                right: { x: t.x - inset, y: t.y + 3, anchor: "end" as const },
                top: { x: t.x, y: t.y + inset + 4, anchor: "middle" as const },
                bottom: { x: t.x, y: t.y - inset, anchor: "middle" as const },
              }[t.orientation];
              return (
                <text
                  key={t.id}
                  x={pos.x}
                  y={pos.y}
                  textAnchor={pos.anchor}
                  className={`${subFill} text-[7px] font-medium`}
                >
                  {t.label}
                </text>
              );
            })}
          </svg>
        );
      }

      default:
        return (
          <svg width="140" height="100" viewBox="0 0 140 100">
            <rect x="10" y="15" width="120" height="70" fill="hsl(var(--victron-blue))" stroke="hsl(var(--victron-blue-light))" strokeWidth="2" rx="8" />
            <text x="70" y="55" textAnchor="middle" className="fill-white text-sm font-semibold">{name || "Component"}</text>
          </svg>
        );
    }
  };

  return (
    <div
      className={`schematic-component cursor-pointer transition-all pointer-events-auto ${
        selected ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""
      } ${
        validationStatus === "error" 
          ? "ring-2 ring-red-500 ring-offset-2 ring-offset-background animate-pulse" 
          : validationStatus === "warning"
          ? "ring-2 ring-yellow-500 ring-offset-2 ring-offset-background"
          : ""
      }`}
      onClick={onClick}
    >
      <div
        className="hover-elevate active-elevate-2 rounded-md relative"
        style={{ background: 'transparent', width: dims.width, height: dims.height }}
      >
        {/* The artwork is drawn at its natural size and turned with a CSS
            transform, centred inside the rotated footprint. Terminals are not
            wrapped: getComponentTerminals already returns them in rotated
            coordinates, so rotating them again would double the transform. */}
        {rotated ? (
          <div
            className="component-artwork"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: baseDims.width,
              height: baseDims.height,
              transform: `translate(-50%, -50%) rotate(${orientation.rotation}deg) scale(${orientation.mirrorX ? -1 : 1}, ${orientation.mirrorY ? -1 : 1})`,
              // Undo the transform for text only, so labels never read
              // backwards or upside down. See .component-artwork in index.css.
              ...(labelCounter as React.CSSProperties),
            }}
          >
            {renderShape()}
          </div>
        ) : (
          renderShape()
        )}

        {viewMode === 'load' && loadLabel && (
           <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
             <div className="bg-background/95 border border-primary text-foreground px-2 py-0.5 rounded shadow-sm text-[10px] font-bold">
               {loadLabel}
             </div>
           </div>
        )}

        {/* Terminal connection points overlay */}
        {terminals.length > 0 && (
          <svg
            className="absolute top-0 left-0 pointer-events-none"
            width={dims.width}
            height={dims.height}
            viewBox={`0 0 ${dims.width} ${dims.height}`}
            style={{ overflow: 'visible', zIndex: 10 }}
          >
            {terminals.map((terminal) => {
              const isHighlighted = highlightedTerminals.includes(terminal.id);
              return (
                <g key={terminal.id}>
                  {/* Terminal connection point */}
                  <circle
                    cx={terminal.x}
                    cy={terminal.y}
                    r={isHighlighted ? 10 : 7}
                    fill={terminal.color}
                    stroke="white"
                    strokeWidth={isHighlighted ? 3 : 2}
                    className="pointer-events-auto cursor-crosshair"
                    style={{ pointerEvents: 'auto' }}
                    opacity={isHighlighted ? 1 : 0.95}
                    onClick={(e) => handleTerminalClick(terminal, e)}
                    data-testid={`terminal-${type}-${terminal.id}`}
                  />

                  {/* Pulsing ring when highlighted */}
                  {isHighlighted && (
                    <circle
                      cx={terminal.x}
                      cy={terminal.y}
                      r={12}
                      fill="none"
                      stroke={terminal.color}
                      strokeWidth={2}
                      opacity={0.6}
                      className="pointer-events-none"
                    >
                      <animate
                        attributeName="r"
                        values="8;14;8"
                        dur="1.5s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.8;0.2;0.8"
                        dur="1.5s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
