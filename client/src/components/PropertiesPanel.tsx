import { useState, useEffect } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Calculator, Settings, ShoppingCart, Tag, AlertCircle, Info, ChevronLeft, Trash2, RotateCw, RotateCcw, FlipHorizontal, FlipVertical } from "lucide-react";
import type { ValidationResult, Wire, SchematicComponent } from "@shared/schema";
import { analyzeElectricalDesign } from "@shared/electrical-analysis";
import { findBatteryBanks, getBankForBattery } from "@shared/battery-bank";
import { formatWireGauge, formatWireLength, feetToDisplayLength, displayLengthToFeet, lengthUnitLabel, type LengthUnit } from "@/lib/wire-calculator";
import { mpptHasLoadOutput } from "@/lib/terminal-config";
import { FUSE_TYPES, getFuseType, smallestRatingFor, suggestFuseType, DC_BREAKER_RATINGS, AC_BREAKER_RATINGS, type FuseType } from "@shared/protection-devices";
import { lynxSlotRating } from "@shared/protection-analysis";
import { AC_OUTPUT_OPTIONS, getInverterACVoltage, type ACOutputConfig } from "@shared/ac-voltage";
import { SaveFeedback } from "@/components/SaveFeedback";

interface WireCalculation {
  current?: number;
  totalCurrent?: number; // Total current (before dividing by parallel count)
  parallelCount?: number; // Number of parallel wires
  length?: number;
  voltage?: number;
  recommendedGauge?: string;
  voltageDrop?: number;
  voltageDropPercent?: number;
  status?: "valid" | "warning" | "error";
  message?: string;
}

interface PropertiesPanelProps {
  selectedComponent?: SchematicComponent;
  selectedWire?: {
    id: string;
    fromComponentId: string;
    toComponentId: string;
    fromTerminal: string;
    toTerminal: string;
    polarity: string;
    gauge?: string;
    length: number;
    lengthEstimated?: boolean;
  };
  wireCalculation?: WireCalculation; // For backward compatibility when wire is selected
  wireCalculations?: Record<string, WireCalculation>; // Map of wireId -> calculation
  validationResult?: ValidationResult | null;
  wires?: Wire[];
  components?: SchematicComponent[];
  systemVoltage?: number;
  lengthUnit?: LengthUnit;
  onEditWire?: (wire: any) => void;
  onUpdateComponent?: (id: string, updates: any) => void;
  onUpdateWire?: (wireId: string, updates: Partial<Wire>) => void;
  onWireSelect?: (wire: Wire | null) => void;
  onComponentSelect?: (component: SchematicComponent | null) => void;
  onCreateParallelWires?: (wireId: string, count: number) => void;
  onDeleteComponent?: (componentId: string) => void;
  onDeleteWire?: (wireId: string) => void;
}

/**
 * AC output voltage selector for inverters and inverter/chargers.
 * Victron ships 120V (NA), 230V (EU/AU) and 120/240V split-phase models, so
 * the output voltage is a property of the unit rather than a global assumption.
 */
function ACOutputVoltageField({
  component,
  onUpdateComponent,
  onSaved,
}: {
  component: SchematicComponent;
  onUpdateComponent?: (id: string, updates: Partial<SchematicComponent>) => void;
  onSaved?: () => void;
}) {
  const current = (component.properties?.acOutputVoltage as ACOutputConfig) ?? "120";
  const selected = AC_OUTPUT_OPTIONS.find(o => o.value === current) ?? AC_OUTPUT_OPTIONS[0];

  return (
    <div className="space-y-2">
      <Label>AC Output Voltage</Label>
      <Select
        value={current}
        onValueChange={(value) => {
          onUpdateComponent?.(component.id, {
            properties: { ...component.properties, acOutputVoltage: value as ACOutputConfig },
          });
          onSaved?.();
        }}
      >
        <SelectTrigger data-testid="select-ac-output-voltage">
          <SelectValue placeholder="Select AC output" />
        </SelectTrigger>
        <SelectContent>
          {AC_OUTPUT_OPTIONS.map(o => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="text-xs text-muted-foreground">{selected.description}</div>
    </div>
  );
}

// Helper function to get available voltages for a component type
function getAvailableVoltages(componentType: string): number[] {
  switch (componentType) {
    case 'ac-load':
      // AC loads use AC voltages (110V/120V/220V/230V/240V)
      return [110, 120, 220, 230, 240];
    case 'solar-panel':
      // Solar panels use PV voltage (Vmp - Maximum Power Voltage), not system DC voltage
      // Typical Vmp values: 18V, 20V, 36V, 40V, 72V, etc.
      return [18, 20, 36, 40, 72, 100];
    case 'multiplus':
    case 'quattro':
    case 'phoenix-inverter':
    case 'mppt':
    case 'battery-protect':
    case 'argofet':
    case 'cyrix-ct':
    case 'inverter':
    case 'cerbo':
    case 'smartshunt':
    case 'battery':
      return [12, 24, 48];
    case 'blue-smart-charger':
    case 'orion-dc-dc':
    case 'alternator':
      return [12, 24];
    case 'dc-load':
      // DC loads use DC voltages
      return [12, 24, 48];
    default:
      // Generic components - common DC voltages
      return [12, 24, 48];
  }
}

// All components now use 'watts' consistently

// Helper function to detect if a wire is AC
function isACWire(
  wire: { polarity: string; fromTerminal: string; toTerminal: string; fromComponentId?: string; toComponentId?: string },
  components: SchematicComponent[] = []
): boolean {
  // Check if polarity is already AC type
  if (wire.polarity === "hot" || wire.polarity === "neutral" || wire.polarity === "ground") {
    return true;
  }
  
  // Check if terminals are AC type
  if (wire.fromTerminal.startsWith("ac-") || wire.toTerminal.startsWith("ac-")) {
    return true;
  }
  
  // Check if connected components are AC type
  if (wire.fromComponentId && wire.toComponentId) {
    const fromComp = components.find(c => c.id === wire.fromComponentId);
    const toComp = components.find(c => c.id === wire.toComponentId);
    
    if (fromComp?.type === "ac-load" || fromComp?.type === "ac-panel" ||
        toComp?.type === "ac-load" || toComp?.type === "ac-panel") {
      return true;
    }
  }
  
  return false;
}

// Calculate bus bar totals from connected components
function calculateBusBarTotals(
  busBarId: string,
  busBarType: string,
  wires: Wire[] = [],
  components: SchematicComponent[] = []
): { totalCurrent: number; totalWatts: number; voltage: number } {
  // Find all wires connected to this bus bar
  const connectedWires = wires.filter(
    w => w.fromComponentId === busBarId || w.toComponentId === busBarId
  );

  let totalCurrent = 0;
  let totalWatts = 0;
  let voltage = 12; // Default
  const visitedComps = new Set<string>(); // Track components to prevent double-counting with parallel wires

  // For each connected wire, find the component on the other end
  connectedWires.forEach(wire => {
    const otherComponentId = wire.fromComponentId === busBarId 
      ? wire.toComponentId 
      : wire.fromComponentId;
    
    // Skip if we've already counted this component (handles parallel wires)
    if (visitedComps.has(otherComponentId)) return;
    visitedComps.add(otherComponentId);
    
    const otherComponent = components.find(c => c.id === otherComponentId);
    if (!otherComponent) return;

    const props = otherComponent.properties || {};
    
    // Get voltage from bus bar or connected component
    if (props.voltage) {
      voltage = props.voltage;
    }

    // Calculate current/watts from the component
    // For loads: use their watts/current
    // For sources (chargers, inverters): use their output
    if (otherComponent.type === 'dc-load' || otherComponent.type === 'ac-load') {
      const loadWatts = props.watts || props.power || 0;
      const loadCurrent = props.current || props.amps || 0;
      
      if (loadWatts > 0) {
        totalWatts += loadWatts;
        totalCurrent += loadWatts / (props.voltage || voltage);
      } else if (loadCurrent > 0) {
        totalCurrent += loadCurrent;
        totalWatts += loadCurrent * (props.voltage || voltage);
      }
    } else if (otherComponent.type === 'inverter' || otherComponent.type === 'phoenix-inverter' || otherComponent.type === 'multiplus' || otherComponent.type === 'quattro') {
      // Inverters draw current from DC side
      const inverterWatts = props.watts || props.powerRating || 0;
      if (inverterWatts > 0) {
        totalWatts += inverterWatts;
        totalCurrent += inverterWatts / (props.voltage || voltage);
      }
    } else if (otherComponent.type === 'mppt' || otherComponent.type === 'blue-smart-charger' || otherComponent.type === 'orion-dc-dc') {
      // Chargers output current to bus bar
      const chargeCurrent = props.amps || props.current || 0;
      if (chargeCurrent > 0) {
        totalCurrent += chargeCurrent;
        totalWatts += chargeCurrent * (props.voltage || voltage);
      }
    }
  });

  return { totalCurrent, totalWatts, voltage };
}

/**
 * Calculate current through SmartShunt
 * Current flows from battery-minus terminal to system-minus terminal
 */
function calculateSmartShuntCurrent(
  smartShuntId: string,
  wires: Wire[] = [],
  components: SchematicComponent[] = []
): number {
  // Find the wire connecting battery-minus to system-minus
  // The current through the SmartShunt is the current on the wire from system-minus
  const systemMinusWire = wires.find(w => 
    (w.fromComponentId === smartShuntId && w.fromTerminal === 'system-minus') ||
    (w.toComponentId === smartShuntId && w.toTerminal === 'system-minus')
  );
  
  if (!systemMinusWire) return 0;
  
  // Find what's connected to system-minus (bus bar, loads, etc.)
  const otherCompId = systemMinusWire.fromComponentId === smartShuntId 
    ? systemMinusWire.toComponentId 
    : systemMinusWire.fromComponentId;
  const otherComp = components.find(c => c.id === otherCompId);
  
  if (!otherComp) return 0;
  
  // Calculate total current from all loads connected to system-minus side
  // This is similar to bus bar calculation but for the system-minus connection
  let totalCurrent = 0;
  
  // Find all wires connected to the component on system-minus side
  const connectedWires = wires.filter(w => 
    (w.fromComponentId === otherCompId || w.toComponentId === otherCompId) &&
    w.polarity === 'negative'
  );
  
  for (const wire of connectedWires) {
    const wireOtherCompId = wire.fromComponentId === otherCompId 
      ? wire.toComponentId 
      : wire.fromComponentId;
    const wireOtherComp = components.find(c => c.id === wireOtherCompId);
    
    if (!wireOtherComp) continue;
    
    // Calculate current from loads
    if (wireOtherComp.type === 'dc-load') {
      const loadWatts = (wireOtherComp.properties?.watts || wireOtherComp.properties?.power || 0) as number;
      const loadVoltage = wireOtherComp.properties?.voltage as number || 12;
      if (loadWatts > 0 && loadVoltage > 0) {
        totalCurrent += loadWatts / loadVoltage;
      }
    } else if (wireOtherComp.type === 'inverter' || wireOtherComp.type === 'phoenix-inverter' || wireOtherComp.type === 'multiplus' || wireOtherComp.type === 'quattro') {
      // Inverters draw current from DC side
      const inverterWatts = (wireOtherComp.properties?.watts || wireOtherComp.properties?.powerRating || 0) as number;
      const inverterVoltage = wireOtherComp.properties?.voltage as number || 12;
      if (inverterWatts > 0 && inverterVoltage > 0) {
        totalCurrent += inverterWatts / inverterVoltage;
      }
    } else if (wireOtherComp.type === 'busbar-negative') {
      // If connected to a bus bar, calculate from bus bar
      const busBarTotals = calculateBusBarTotals(wireOtherCompId, 'busbar-negative', wires, components);
      totalCurrent += busBarTotals.totalCurrent;
    }
  }
  
  return totalCurrent;
}

/**
 * Calculate current through a fuse
 * Current flows from "in" terminal to "out" terminal
 */
function calculateFuseCurrent(
  fuseId: string,
  wires: Wire[] = [],
  components: SchematicComponent[] = [],
  systemVoltage: number = 12
): number {
  // Find the wire connected to fuse "out" terminal (downstream side)
  const fuseOutWire = wires.find(w => 
    (w.fromComponentId === fuseId && w.fromTerminal === 'out') ||
    (w.toComponentId === fuseId && w.toTerminal === 'out')
  );
  
  if (!fuseOutWire) return 0;
  
  // Find what's connected downstream of the fuse
  const downstreamCompId = fuseOutWire.fromComponentId === fuseId 
    ? fuseOutWire.toComponentId 
    : fuseOutWire.fromComponentId;
  const downstreamComp = components.find(c => c.id === downstreamCompId);
  
  if (!downstreamComp) return 0;
  
  // Calculate NET current: loads minus sources (charging reduces battery discharge)
  let totalLoadCurrent = 0;
  let totalSourceCurrent = 0;
  
  // If connected to a bus bar, calculate from bus bar
  if (downstreamComp.type === 'busbar-positive') {
    // Find all wires connected to the bus bar
    const busBarWires = wires.filter(w => 
      (w.fromComponentId === downstreamCompId && w.polarity === 'positive') ||
      (w.toComponentId === downstreamCompId && w.polarity === 'positive')
    );
    
    const visitedComps = new Set<string>();
    
    for (const wire of busBarWires) {
      const otherCompId = wire.fromComponentId === downstreamCompId 
        ? wire.toComponentId 
        : wire.fromComponentId;
      
      if (visitedComps.has(otherCompId)) continue;
      visitedComps.add(otherCompId);
      
      const otherComp = components.find(c => c.id === otherCompId);
      if (!otherComp) continue;
      
      // Sources (MPPT, chargers) - these REDUCE current through fuse (charging battery)
      if (otherComp.type === 'mppt' || otherComp.type === 'blue-smart-charger' || otherComp.type === 'orion-dc-dc') {
        const sourceCurrent = (otherComp.properties?.maxCurrent || otherComp.properties?.current || otherComp.properties?.amps || 0) as number;
        if (sourceCurrent > 0) {
          totalSourceCurrent += sourceCurrent;
        }
      }
      // Loads (inverters, DC loads) - these INCREASE current through fuse
      else if (otherComp.type === 'inverter' || otherComp.type === 'phoenix-inverter' || otherComp.type === 'multiplus' || otherComp.type === 'quattro') {
        // Calculate inverter DC input from AC loads
        const inverterDC = calculateInverterDCInput(otherComp.id, wires, components, systemVoltage);
        if (inverterDC.dcInputCurrent > 0) {
          totalLoadCurrent += inverterDC.dcInputCurrent;
        }
      }
      else if (otherComp.type === 'dc-load') {
        const loadWatts = (otherComp.properties?.watts || otherComp.properties?.power || 0) as number;
        const loadVoltage = (otherComp.properties?.voltage as number) || systemVoltage;
        if (loadWatts > 0 && loadVoltage > 0) {
          totalLoadCurrent += loadWatts / loadVoltage;
        }
      }
      else if (otherComp.type === 'dc-panel') {
        // Trace through DC panel to find loads
        const panelWires = wires.filter(w => 
          (w.fromComponentId === otherCompId && w.polarity === 'positive') ||
          (w.toComponentId === otherCompId && w.polarity === 'positive')
        );
        for (const panelWire of panelWires) {
          const panelLoadId = panelWire.fromComponentId === otherCompId 
            ? panelWire.toComponentId 
            : panelWire.fromComponentId;
          const panelLoad = components.find(c => c.id === panelLoadId);
          if (panelLoad && panelLoad.type === 'dc-load') {
            const loadWatts = (panelLoad.properties?.watts || panelLoad.properties?.power || 0) as number;
            const loadVoltage = (panelLoad.properties?.voltage as number) || systemVoltage;
            if (loadWatts > 0 && loadVoltage > 0) {
              totalLoadCurrent += loadWatts / loadVoltage;
            }
          }
        }
      }
    }
  } else {
    // Direct connection - calculate from the component
    if (downstreamComp.type === 'dc-load') {
      const loadWatts = (downstreamComp.properties?.watts || downstreamComp.properties?.power || 0) as number;
      const loadVoltage = (downstreamComp.properties?.voltage as number) || systemVoltage;
      if (loadWatts > 0 && loadVoltage > 0) {
        totalLoadCurrent = loadWatts / loadVoltage;
      }
    } else if (downstreamComp.type === 'inverter' || downstreamComp.type === 'phoenix-inverter' || downstreamComp.type === 'multiplus' || downstreamComp.type === 'quattro') {
      const inverterDC = calculateInverterDCInput(downstreamComp.id, wires, components, systemVoltage);
      if (inverterDC.dcInputCurrent > 0) {
        totalLoadCurrent = inverterDC.dcInputCurrent;
      }
    }
  }
  
  // Net current = loads minus sources (charging reduces battery discharge)
  return Math.max(0, totalLoadCurrent - totalSourceCurrent);
}

/**
 * Calculate inverter DC input power from connected AC loads
 * Similar to calculateBusBarTotals but for inverters
 */
function calculateInverterDCInput(
  inverterId: string,
  wires: Wire[] = [],
  components: SchematicComponent[] = [],
  systemVoltage: number = 12,
  inverterEfficiency: number = 0.875
): { acLoadWatts: number; dcInputWatts: number; dcInputCurrent: number; acVoltage: number; reason?: string } {
  const inverter = components.find(c => c.id === inverterId);
  const value = analyzeElectricalDesign({ components, wires, systemVoltage }, { inverterEfficiency }).components[inverterId];
  const known = value?.status === 'known';
  const dcInputCurrent = known ? value.currentA ?? 0 : 0;
  const dcInputWatts = dcInputCurrent * systemVoltage;
  return { dcInputCurrent, dcInputWatts, acLoadWatts: value?.source.includes('connected AC') ? dcInputWatts * inverterEfficiency : 0, acVoltage: inverter ? getInverterACVoltage(inverter) : 120, reason: known ? undefined : value?.reason ?? 'Add the intended AC loads or a reviewed DC input sizing current.' };
}

export function PropertiesPanel({ selectedComponent, selectedWire, wireCalculation, wireCalculations = {}, validationResult, wires = [], components = [], systemVoltage = 12, lengthUnit = "ft", onEditWire, onUpdateComponent, onUpdateWire, onWireSelect, onComponentSelect, onCreateParallelWires, onDeleteComponent, onDeleteWire }: PropertiesPanelProps) {
  // State for controlled inputs with auto-calculation
  const [voltage, setVoltage] = useState<number>(12);
  const [current, setCurrent] = useState<number>(0);
  const [watts, setWatts] = useState<number>(0);
  
  // Battery-specific state
  const [batteryType, setBatteryType] = useState<string>('LiFePO4');
  const [capacity, setCapacity] = useState<number>(200);
  const [safeDOD, setSafeDOD] = useState<number>(80);
  
  // Load-specific state
  const [dailyHours, setDailyHours] = useState<number>(24);
  
  // Fuse-specific state
  const [fuseRating, setFuseRating] = useState<number>(400);
  
  // Inverter-specific state (separate from generic watts)
  const [inverterWatts, setInverterWatts] = useState<number>(3000);

  // Wire editing state
  const [wireGauge, setWireGauge] = useState<string>("");
  const [wirePolarity, setWirePolarity] = useState<string>("positive");
  const [wireLength, setWireLength] = useState<string>("0");
  const [wireMaterial, setWireMaterial] = useState<string>("copper");

  // Save feedback state
  const [showSaveFeedback, setShowSaveFeedback] = useState(false);

  // Sync state when selectedComponent changes
  useEffect(() => {
    if (selectedComponent) {
      const props = selectedComponent.properties || {};
      // For AC loads, use acVoltage property, fallback to voltage, then default
      // For AC loads, use acVoltage property, fallback to voltage, then default
      const componentVoltage = selectedComponent.type === 'ac-load'
        ? (props.acVoltage || props.voltage || 120)
        : (props.voltage || 12);
      setVoltage(componentVoltage);
      
      // Get watts and current from properties
      const componentWatts = props.watts || props.power || 0;
      setWatts(componentWatts);
      
      // For components that use amps, prioritize amps over current
      // SmartShunt doesn't have amps input - it calculates current
      let componentCurrent = 0;
      if (['mppt', 'blue-smart-charger', 'orion-dc-dc', 'battery-protect'].includes(selectedComponent.type)) {
        componentCurrent = props.amps || props.current || 0;
      } else if (selectedComponent.type !== 'smartshunt') {
        componentCurrent = props.current || props.amps || 0;
      }
      
      // Auto-calculate current from watts if current is missing/zero but watts is set
      // This handles cases where components are created with default watts but no current
      if (componentCurrent === 0 && componentWatts > 0 && componentVoltage > 0) {
        componentCurrent = componentWatts / componentVoltage;
      }
      
      setCurrent(componentCurrent);
      setBatteryType(props.batteryType || 'LiFePO4');
      setCapacity(props.capacity || 200);
      
      // Set safeDOD based on battery type if not specified
      const batteryTypeForDOD = props.batteryType || 'LiFePO4';
      const defaultDOD = batteryTypeForDOD === 'LiFePO4' || batteryTypeForDOD === 'Lithium' ? 80 : 50;
      setSafeDOD(props.safeDOD || defaultDOD);
      
      setFuseRating(props.fuseRating || props.amps || 400);
      setInverterWatts(props.watts || props.powerRating || 3000);
      
      // Set dailyHours for loads (default to 24 if not specified)
      if (selectedComponent.type === 'dc-load' || selectedComponent.type === 'ac-load') {
        setDailyHours(props.dailyHours ?? 24);
      }
    }
  }, [selectedComponent?.id, selectedComponent?.properties, selectedComponent?.type]);

  // Sync wire state when selectedWire changes
  useEffect(() => {
    if (selectedWire) {
      const gaugeValue = selectedWire.gauge ? selectedWire.gauge.replace(" AWG", "") : "10";
      setWireGauge(gaugeValue);
      setWirePolarity(selectedWire.polarity || "positive");
      setWireLength(feetToDisplayLength(selectedWire.length || 0, lengthUnit).toFixed(2));
      setWireMaterial((selectedWire as any).conductorMaterial || "copper");
    }
  }, [selectedWire?.id, selectedWire?.gauge, selectedWire?.polarity, selectedWire?.length, lengthUnit]);

  // Handle voltage change - recalculate current if watts is set
  const handleVoltageChange = (newVoltage: number) => {
    if (isNaN(newVoltage) || newVoltage <= 0) return;

    setVoltage(newVoltage);

    // For AC loads, store in acVoltage property; for others, use voltage property
    const voltageProperty = selectedComponent!.type === 'ac-load' 
      ? { acVoltage: newVoltage }
      : { voltage: newVoltage };

    // Recalculate current based on watts if watts is non-zero
    if (watts > 0) {
      const newCurrent = watts / newVoltage;
      setCurrent(newCurrent);
      onUpdateComponent?.(selectedComponent!.id, {
        properties: { ...selectedComponent!.properties, ...voltageProperty, current: newCurrent, watts }
      });
      triggerSaveFeedback();
    } else {
      onUpdateComponent?.(selectedComponent!.id, {
        properties: { ...selectedComponent!.properties, ...voltageProperty, current, watts }
      });
      triggerSaveFeedback();
    }
  };

  // Handle current (amps) change - auto-calculate watts
  const handleCurrentChange = (newCurrent: number) => {
    if (isNaN(newCurrent)) return;

    setCurrent(newCurrent);

    // Auto-calculate watts: P = V × I
    const newWatts = voltage * newCurrent;
    setWatts(newWatts);

    onUpdateComponent?.(selectedComponent!.id, {
      properties: { ...selectedComponent!.properties, voltage, current: newCurrent, watts: newWatts }
    });
    triggerSaveFeedback();
  };

  // Handle watts change - auto-calculate current
  const handleWattsChange = (newWatts: number) => {
    if (isNaN(newWatts)) return;

    setWatts(newWatts);

    // Auto-calculate current: I = P / V
    if (voltage > 0) {
      const newCurrent = newWatts / voltage;
      setCurrent(newCurrent);

      onUpdateComponent?.(selectedComponent!.id, {
        properties: { ...selectedComponent!.properties, voltage, current: newCurrent, watts: newWatts }
      });
      triggerSaveFeedback();
    } else {
      onUpdateComponent?.(selectedComponent!.id, {
        properties: { ...selectedComponent!.properties, voltage, current, watts: newWatts }
      });
      triggerSaveFeedback();
    }
  };

  // Trigger save feedback - reset first to ensure animation triggers
  const triggerSaveFeedback = () => {
    setShowSaveFeedback(false);
    // Use setTimeout to ensure state reset happens before setting to true
    setTimeout(() => {
      setShowSaveFeedback(true);
    }, 10);
  };

  // Current flowing through a pass-through device (fuse, switch) = the largest
  // current on any wire connected to it. Uses the already-computed wire currents
  // so it stays correct as the routing/topology changes.
  const getThroughCurrent = (componentId: string): number => {
    let maxCurrent = 0;
    for (const w of wires) {
      if (w.fromComponentId === componentId || w.toComponentId === componentId) {
        const calc = wireCalculations[w.id];
        const amps = (calc?.current ?? calc?.totalCurrent ?? 0) as number;
        if (amps > maxCurrent) maxCurrent = amps;
      }
    }
    return maxCurrent;
  };

  // Handle wire property updates
  const handleWireGaugeChange = (value: string) => {
    if (!selectedWire || !onUpdateWire) return;
    const formattedGauge = value && !value.endsWith("AWG") ? `${value} AWG` : value;
    setWireGauge(value);
    onUpdateWire(selectedWire.id, { gauge: formattedGauge });
    triggerSaveFeedback();
  };

  const handleWirePolarityChange = (value: string) => {
    if (!selectedWire || !onUpdateWire) return;
    setWirePolarity(value);
    onUpdateWire(selectedWire.id, { polarity: value as "positive" | "negative" | "ground" });
    triggerSaveFeedback();
  };

  const rotateSelected = (delta: number) => {
    if (!selectedComponent || !onUpdateComponent) return;
    const current = Number(selectedComponent.properties?.rotation ?? 0);
    const next = ((current + delta) % 360 + 360) % 360;
    onUpdateComponent(selectedComponent.id, {
      properties: { ...selectedComponent.properties, rotation: next },
    });
    triggerSaveFeedback();
  };

  const toggleMirror = (axis: "mirrorX" | "mirrorY") => {
    if (!selectedComponent || !onUpdateComponent) return;
    onUpdateComponent(selectedComponent.id, {
      properties: {
        ...selectedComponent.properties,
        [axis]: !selectedComponent.properties?.[axis],
      },
    });
    triggerSaveFeedback();
  };

  const handleWireLengthChange = (value: string) => {
    if (!selectedWire || !onUpdateWire) return;
    const displayValue = parseFloat(value) || 0;
    setWireLength(value);
    onUpdateWire(selectedWire.id, { length: displayLengthToFeet(displayValue, lengthUnit), lengthEstimated: false });
    triggerSaveFeedback();
  };

  const handleWireMaterialChange = (value: string) => {
    if (!selectedWire || !onUpdateWire) return;
    setWireMaterial(value);
    onUpdateWire(selectedWire.id, { conductorMaterial: value as "copper" | "aluminum" });
    triggerSaveFeedback();
  };

  return (
    <div className="w-80 shrink-0 border-l bg-card flex flex-col h-full relative">
      <SaveFeedback show={showSaveFeedback} />
      <div className="p-4 border-b">
        <h2 className="font-semibold text-lg">Properties</h2>
      </div>

      <Tabs defaultValue="properties" className="flex-1 flex flex-col min-h-0">
        <TabsList className="mx-4 mt-4 flex-shrink-0">
          <TabsTrigger value="properties" className="flex-1 gap-2" data-testid="tab-properties">
            <Settings className="h-4 w-4" />
            Settings
          </TabsTrigger>
          <TabsTrigger value="calculations" className="flex-1 gap-2" data-testid="tab-calculations">
            <Calculator className="h-4 w-4" />
            Calc
          </TabsTrigger>
        </TabsList>

        <ScrollArea className="flex-1 min-h-0">
          <TabsContent value="properties" className="p-4 space-y-4 mt-0 pr-2">
            {/* Display issues for selected component or wire */}
            {(() => {
              // Only show issues if we have a selection
              if (!selectedComponent && !selectedWire) {
                return null;
              }
              
              const relevantIssues = validationResult?.issues.filter(issue => {
                // If component is selected (and wire is NOT selected), only show component issues
                if (selectedComponent && !selectedWire) {
                  // Primary check: component must be in componentIds
                  if (issue.componentIds && issue.componentIds.includes(selectedComponent.id)) {
                  return true;
                }
                  // Secondary check: if it's a wire issue, the wire must connect to this component
                  // But only if the issue doesn't have componentIds (to avoid double-matching)
                  if (!issue.componentIds || issue.componentIds.length === 0) {
                    if (issue.wireId) {
                      const wire = wires.find(w => w.id === issue.wireId);
                      if (wire && (wire.fromComponentId === selectedComponent.id || wire.toComponentId === selectedComponent.id)) {
                  return true;
                      }
                    }
                    const issueWireIds = issue.wireIds;
                    if (issueWireIds && issueWireIds.length > 0) {
                      const matchingWire = wires.find(w => issueWireIds.includes(w.id) && 
                        (w.fromComponentId === selectedComponent.id || w.toComponentId === selectedComponent.id));
                      if (matchingWire) {
                        return true;
                      }
                    }
                }
                return false;
                }
                
                // Priority: If wire is selected, show wire issues (even if component is also selected)
                if (selectedWire) {
                  // Must be for this specific wire (wire issues can have both wireId and componentIds)
                  if (issue.wireId === selectedWire.id) {
                    return true;
                  }
                  if (issue.wireIds && issue.wireIds.includes(selectedWire.id)) {
                    return true;
                  }
                  // Don't show component-only issues (issues without wireId/wireIds) when wire is selected
                  return false;
                }
              }) || [];

              if (relevantIssues.length > 0) {
                return (
                  <div className="space-y-2 mb-4">
                    <Label className="text-sm font-semibold">Issues</Label>
                    {relevantIssues.map((issue, idx) => (
                      <Alert
                        key={idx}
                        variant={issue.severity === "error" ? "destructive" : issue.severity === "warning" ? "default" : "default"}
                        className={issue.severity === "warning" ? "border-yellow-500 bg-yellow-50 dark:bg-yellow-950/30" : ""}
                      >
                        {issue.severity === "error" ? (
                          <AlertCircle className="h-4 w-4 text-red-600" />
                        ) : issue.severity === "warning" ? (
                          <AlertCircle className="h-4 w-4 text-yellow-600" />
                        ) : (
                          <Info className="h-4 w-4 text-blue-600" />
                        )}
                        <AlertTitle className="text-sm font-semibold">
                          {issue.severity === "error" ? "Error" : issue.severity === "warning" ? "Warning" : "Info"}
                        </AlertTitle>
                        <AlertDescription className="text-sm">
                          <div className="mt-1">{issue.message}</div>
                          {issue.suggestion && (
                            <div className="mt-2 text-xs text-muted-foreground">
                              <strong>Suggestion:</strong> {issue.suggestion}
                            </div>
                          )}
                        </AlertDescription>
                      </Alert>
                    ))}
                    <Separator className="my-4" />
                  </div>
                );
              }
              return null;
            })()}

            {selectedWire ? (
              <div key={selectedWire.id}>
                <div className="space-y-2">
                  <Label>Wire Connection</Label>
                  <div className="text-sm text-muted-foreground p-2 bg-muted rounded-md">
                    {selectedWire.fromComponentId} → {selectedWire.toComponentId}
                  </div>
                </div>

                {onDeleteWire && (
                  <Button
                    variant="destructive"
                    size="sm"
                    className="w-full gap-2 mt-3"
                    onClick={() => onDeleteWire(selectedWire.id)}
                    data-testid="button-delete-wire"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Wire
                  </Button>
                )}

                <Separator />

                {/* Show calculated wire current/power if available */}
                {(() => {
                  const calc = wireCalculation || wireCalculations[selectedWire.id];
                  if (calc && calc.current != null && calc.current > 0) {
                    return (
                      <>
                        <div className="space-y-2">
                          <Label>Calculated Load</Label>
                          <div className="text-sm font-mono bg-muted p-2 rounded-md">
                            <div>Current: {calc.current.toFixed(1)}A</div>
                            {calc.voltage && (
                              <div>Voltage: {calc.voltage}V</div>
                            )}
                            {calc.current && calc.voltage && (
                              <div>Power: {(calc.current * calc.voltage).toFixed(0)}W</div>
                            )}
                          </div>
                        </div>
                        <Separator />
                      </>
                    );
                  }
                  return null;
                })()}

                <div className="space-y-4">
                  <h3 className="text-sm font-medium">Wire Properties</h3>
                  <div className="space-y-2">
                    <Label>Polarity</Label>
                    <Select value={wirePolarity} onValueChange={handleWirePolarityChange}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select polarity" />
                      </SelectTrigger>
                      <SelectContent>
                        {selectedWire && isACWire(selectedWire, components) ? (
                          // AC wire options
                          <>
                            <SelectItem value="hot">Hot</SelectItem>
                            <SelectItem value="neutral">Neutral</SelectItem>
                            <SelectItem value="ground">Ground</SelectItem>
                          </>
                        ) : (
                          // DC wire options
                          <>
                        <SelectItem value="positive">Positive (+)</SelectItem>
                        <SelectItem value="negative">Negative (-)</SelectItem>
                        <SelectItem value="ground">Ground</SelectItem>
                          </>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Wire Gauge</Label>
                    <Select value={wireGauge} onValueChange={handleWireGaugeChange}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select gauge" />
                      </SelectTrigger>
                      <SelectContent>
                        {["4/0", "3/0", "2/0", "1/0", "1", "2", "4", "6", "8", "10", "12", "14", "16", "18"].map(g => (
                          <SelectItem key={g} value={g}>{formatWireGauge(g)} / {formatWireGauge(g, "metric")}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Length ({lengthUnitLabel(lengthUnit)}){selectedWire.lengthEstimated ? ' · AI estimate' : ''}</Label>
                    <Input
                      type="number"
                      value={wireLength}
                      onChange={(e) => handleWireLengthChange(e.target.value)}
                      data-testid="input-wire-length"
                      step="0.1"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Conductor Material</Label>
                    <Select value={wireMaterial} onValueChange={handleWireMaterialChange}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select material" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="copper">Copper</SelectItem>
                        <SelectItem value="aluminum">Aluminum</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Separator />
                  <div className="space-y-2">
                    <Label>From Terminal</Label>
                    <Input
                      value={selectedWire.fromTerminal}
                      data-testid="input-from-terminal"
                      readOnly
                      className="bg-muted"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>To Terminal</Label>
                    <Input
                      value={selectedWire.toTerminal}
                      data-testid="input-to-terminal"
                      readOnly
                      className="bg-muted"
                    />
                  </div>
                </div>
              </div>
            ) : selectedComponent ? (
              <div key={selectedComponent.id}>
                <div className="space-y-2">
                  <Label>Component Name</Label>
                  <Input
                    defaultValue={selectedComponent.name}
                    data-testid="input-component-name"
                    onChange={(e) => {
                      onUpdateComponent?.(selectedComponent.id, { name: e.target.value });
                      triggerSaveFeedback();
                    }}
                  />
                </div>

                {onDeleteComponent && (
                  <Button
                    variant="destructive"
                    size="sm"
                    className="w-full gap-2 mt-3"
                    onClick={() => onDeleteComponent(selectedComponent.id)}
                    data-testid="button-delete-component"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Component
                  </Button>
                )}

                <Separator />

                {['battery', 'inverter', 'multiplus', 'quattro', 'phoenix-inverter', 'orion-dc-dc'].includes(selectedComponent.type) && <div className="space-y-2 my-3">
                  <h3 className="text-sm font-medium">Reviewed calculation inputs</h3>
                  <p className="text-xs text-muted-foreground">Leave unknown values blank. Use manufacturer ratings or reviewed design inputs.</p>
                  {(selectedComponent.type === 'battery' ? [{ key: 'batteryBankId', label: 'Parallel battery bank name', type: 'text' }] :
                    selectedComponent.type === 'orion-dc-dc' ? [{ key: 'inputAmps', label: 'Maximum DC input current (A)', type: 'number' }, { key: 'inputVoltage', label: 'DC input voltage (V)', type: 'number' }, { key: 'outputVoltage', label: 'DC output voltage (V)', type: 'number' }] :
                    [{ key: 'dcInputAmps', label: 'DC input sizing current without AC loads (A)', type: 'number' }]).map(field => <div key={field.key} className="space-y-1">
                    <Label>{field.label}</Label>
                    <Input aria-label={field.label} type={field.type} min={field.type === 'number' ? 0 : undefined} value={selectedComponent.properties?.[field.key] ?? ''} onChange={event => {
                      const properties = { ...selectedComponent.properties };
                      if (event.target.value === '') delete properties[field.key];
                      else properties[field.key] = field.type === 'number' ? Number(event.target.value) : event.target.value;
                      onUpdateComponent?.(selectedComponent.id, { properties }); triggerSaveFeedback();
                    }} />
                  </div>)}
                </div>}

                {/* Bus bar options */}
                {(selectedComponent.type === 'busbar-positive' || selectedComponent.type === 'busbar-negative') && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Bus Bar Options</h3>
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <Label htmlFor="lynx-style">Lynx style</Label>
                        <p className="text-xs text-muted-foreground">Draw this bus bar as a Victron Lynx distributor.</p>
                      </div>
                      <Switch
                        id="lynx-style"
                        checked={!!selectedComponent.properties?.lynxStyle}
                        onCheckedChange={(checked) => {
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, lynxStyle: checked },
                          });
                          triggerSaveFeedback();
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Orientation. Terminals move with the body, so rotating a
                    component re-aims its wires - which is the point: it lets
                    you turn a part to face the run instead of routing around
                    it. */}
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">Orientation</Label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1 px-2"
                      onClick={() => rotateSelected(-90)}
                      data-testid="button-rotate-ccw"
                      title="Rotate 90° counter-clockwise"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1 px-2"
                      onClick={() => rotateSelected(90)}
                      data-testid="button-rotate-cw"
                      title="Rotate 90° clockwise (R)"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant={selectedComponent.properties?.mirrorX ? "default" : "outline"}
                      size="sm"
                      className="h-8 gap-1 px-2"
                      onClick={() => toggleMirror("mirrorX")}
                      data-testid="button-mirror-x"
                      title="Flip horizontally"
                    >
                      <FlipHorizontal className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant={selectedComponent.properties?.mirrorY ? "default" : "outline"}
                      size="sm"
                      className="h-8 gap-1 px-2"
                      onClick={() => toggleMirror("mirrorY")}
                      data-testid="button-mirror-y"
                      title="Flip vertically"
                    >
                      <FlipVertical className="h-3.5 w-3.5" />
                    </Button>
                    <span className="text-xs text-muted-foreground ml-1" data-testid="text-rotation">
                      {Number(selectedComponent.properties?.rotation ?? 0)}°
                    </span>
                  </div>
                </div>

                <Separator />

                {/* Custom component - read-only info snapshotted from the definition */}
                {selectedComponent.type === 'custom' && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">Custom Component</h3>
                    {Array.isArray(selectedComponent.properties?.supportedVoltages) && (selectedComponent.properties.supportedVoltages as number[]).length > 0 ? (
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">DC voltage support</Label>
                        <div className="flex gap-1.5 flex-wrap">
                          {(selectedComponent.properties.supportedVoltages as number[]).map((v) => (
                            <Badge key={v} variant="secondary">{v}V</Badge>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No DC voltage declared for this part, so the voltage-mismatch check skips it. Edit the definition under Custom Components to declare one.
                      </p>
                    )}
                  </div>
                )}

                {/* Battery-specific properties */}
                {selectedComponent.type === 'battery' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Battery Specifications</h3>
                    <div className="space-y-2">
                      <Label>Battery Type</Label>
                      <Select
                        value={batteryType}
                        onValueChange={(value) => {
                          setBatteryType(value);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, batteryType: value }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select battery type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="LiFePO4">LiFePO4 (Lithium Iron Phosphate)</SelectItem>
                          <SelectItem value="AGM">AGM (Absorbed Glass Mat)</SelectItem>
                          <SelectItem value="Lithium">Lithium Ion</SelectItem>
                          <SelectItem value="GEL">GEL</SelectItem>
                          <SelectItem value="FLA">Flooded Lead Acid</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          setVoltage(v);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, voltage: v }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="12">12V</SelectItem>
                          <SelectItem value="24">24V</SelectItem>
                          <SelectItem value="48">48V</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Capacity (Ah)</Label>
                      <Input
                        type="number"
                        value={capacity}
                        data-testid="input-capacity"
                        onChange={(e) => {
                          const c = parseInt(e.target.value) || 0;
                          setCapacity(c);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, capacity: c }
                          });
                          triggerSaveFeedback();
                        }}
                        step="10"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Safe Depth of Discharge (%)</Label>
                      <Input
                        type="number"
                        value={safeDOD}
                        data-testid="input-safe-dod"
                        onChange={(e) => {
                          const dod = parseInt(e.target.value) || 50;
                          setSafeDOD(dod);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, safeDOD: dod }
                          });
                          triggerSaveFeedback();
                        }}
                        min="0"
                        max="100"
                        step="5"
                      />
                      <div className="text-xs text-muted-foreground">
                        Recommended: LiFePO4/Lithium: 80%, AGM/GEL/FLA: 50%
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Total Energy: {voltage * capacity}Wh ({(voltage * capacity / 1000).toFixed(1)}kWh)
                    </div>
                    {(() => {
                      const bank = getBankForBattery(
                        selectedComponent.id,
                        findBatteryBanks(components, wires)
                      );
                      if (!bank || !bank.isSeries) return null;
                      return (
                        <div className="text-xs space-y-1 border border-primary/30 bg-primary/5 p-2 rounded">
                          <div className="font-medium text-foreground">
                            Series Bank: {bank.count} × {bank.perBatteryVoltage}V = {bank.bankVoltage}V
                          </div>
                          <div className="text-muted-foreground">
                            Bank capacity: {bank.capacityAh}Ah @ {bank.bankVoltage}V
                          </div>
                          <div className="text-muted-foreground">
                            Bank energy: {bank.energyWh}Wh ({(bank.energyWh / 1000).toFixed(1)}kWh)
                          </div>
                          {(bank.mixedVoltage || bank.mixedCapacity || bank.mixedType) && (
                            <div className="text-destructive">
                              ⚠ Series batteries should be identical (matched voltage, capacity, and chemistry).
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Inverter-specific properties */}
                {selectedComponent.type === 'inverter' && (() => {
                  const inverterDC = calculateInverterDCInput(selectedComponent.id, wires, components, voltage);
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">Inverter Specifications</h3>
                      <div className="space-y-2">
                        <Label>AC Output Rating (W)</Label>
                        <Input
                          type="number"
                          value={inverterWatts}
                          data-testid="input-watts"
                          onChange={(e) => {
                            const w = parseInt(e.target.value) || 0;
                            setInverterWatts(w);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, watts: w }
                            });
                            triggerSaveFeedback();
                          }}
                          step="100"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Input Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          setVoltage(v);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, voltage: v }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableVoltages(selectedComponent.type).map((v) => (
                            <SelectItem key={v} value={v.toString()}>
                              {v}V DC
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <ACOutputVoltageField
                      component={selectedComponent}
                      onUpdateComponent={onUpdateComponent}
                      onSaved={triggerSaveFeedback}
                    />
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Max DC Current: {Math.ceil((inverterWatts || 3000) / voltage * 1.25)}A (with 25% safety margin)
                    </div>
                    <Separator />
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      <div className="font-medium mb-1">Reviewed DC input demand</div>
                      {inverterDC.reason ? <div>{inverterDC.reason}</div> : <>
                      {inverterDC.acLoadWatts > 0 && <div>Total AC Loads: {inverterDC.acLoadWatts.toFixed(0)}W @ {inverterDC.acVoltage}V</div>}
                      <div>DC Input Power: {inverterDC.dcInputWatts.toFixed(0)}W</div>
                      <div>DC Input Current: {inverterDC.dcInputCurrent.toFixed(1)}A @ {voltage}V</div>
                      </>}
                    </div>
                  </div>
                  );
                })()}


                {/* MPPT-specific properties */}
                {selectedComponent.type === 'mppt' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">MPPT Specifications</h3>
                    
                    {/* MPPT Model Selection */}
                    <div className="space-y-2">
                      <Label>MPPT Model</Label>
                      <Select
                        value={selectedComponent.properties?.model || 'custom'}
                        onValueChange={(value) => {
                          if (value === 'custom') {
                            // Keep current values
                            return;
                          }
                          // Parse model string (e.g., "100|30" = 100V max PV, 30A charge)
                          const [maxPVVoltage, chargeCurrent] = value.split('|').map(Number);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { 
                              ...selectedComponent.properties, 
                              model: value,
                              maxCurrent: chargeCurrent,
                              maxPVVoltage: maxPVVoltage,
                              amps: chargeCurrent,
                              current: chargeCurrent
                            }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select MPPT model" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="75|10">SmartSolar MPPT 75|10 (75V PV, 10A)</SelectItem>
                          <SelectItem value="75|15">SmartSolar MPPT 75|15 (75V PV, 15A)</SelectItem>
                          <SelectItem value="100|15">SmartSolar MPPT 100|15 (100V PV, 15A)</SelectItem>
                          <SelectItem value="100|20">SmartSolar MPPT 100|20 (100V PV, 20A)</SelectItem>
                          <SelectItem value="100|30">SmartSolar MPPT 100|30 (100V PV, 30A)</SelectItem>
                          <SelectItem value="100|50">SmartSolar MPPT 100|50 (100V PV, 50A)</SelectItem>
                          <SelectItem value="150|35">SmartSolar MPPT 150|35 (150V PV, 35A)</SelectItem>
                          <SelectItem value="150|45">SmartSolar MPPT 150|45 (150V PV, 45A)</SelectItem>
                          <SelectItem value="150|60">SmartSolar MPPT 150|60 (150V PV, 60A)</SelectItem>
                          <SelectItem value="150|70">SmartSolar MPPT 150|70 (150V PV, 70A)</SelectItem>
                          <SelectItem value="150|85">SmartSolar MPPT 150|85 (150V PV, 85A)</SelectItem>
                          <SelectItem value="150|100">SmartSolar MPPT 150|100 (150V PV, 100A)</SelectItem>
                          <SelectItem value="250|60">SmartSolar MPPT 250|60 (250V PV, 60A)</SelectItem>
                          <SelectItem value="250|70">SmartSolar MPPT 250|70 (250V PV, 70A)</SelectItem>
                          <SelectItem value="250|85">SmartSolar MPPT 250|85 (250V PV, 85A)</SelectItem>
                          <SelectItem value="250|100">SmartSolar MPPT 250|100 (250V PV, 100A)</SelectItem>
                          <SelectItem value="custom">Custom</SelectItem>
                        </SelectContent>
                      </Select>
                      {mpptHasLoadOutput(selectedComponent.properties) ? (
                        <div className="text-xs text-muted-foreground">
                          This model has LOAD output terminals (right side) with low-voltage
                          disconnect. Wire small DC loads there so the controller can shed
                          them before the battery is over-discharged.
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground">
                          LOAD output terminals are only available on the 75|10, 75|15,
                          100|15 and 100|20 models.
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label>Charge Current (A)</Label>
                      <Input
                        type="number"
                        value={current || 30}
                        data-testid="input-mppt-amps"
                        onChange={(e) => {
                          const amps = parseInt(e.target.value) || 0;
                          setCurrent(amps);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, maxCurrent: amps, amps, current: amps }
                          });
                          triggerSaveFeedback();
                        }}
                        step="5"
                        min="10"
                        max="200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>System Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          setVoltage(v);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, voltage: v }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableVoltages(selectedComponent.type).map((v) => (
                            <SelectItem key={v} value={v.toString()}>
                              {v}V
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {selectedComponent.properties?.maxPVVoltage && (
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        Max PV Input: {selectedComponent.properties.maxPVVoltage}V
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Max Charge Power: {(current || 30) * voltage}W @ {voltage}V
                    </div>
                  </div>
                )}

                {/* Blue Smart Charger-specific properties */}
                {selectedComponent.type === 'blue-smart-charger' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Charger Specifications</h3>
                    <div className="space-y-2">
                      <Label>Charge Current (A)</Label>
                      <Select
                        value={(current || 15).toString()}
                        onValueChange={(value) => {
                          const amps = parseInt(value);
                          setCurrent(amps);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, amps, current: amps }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select charge current" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5">5A</SelectItem>
                          <SelectItem value="7">7A</SelectItem>
                          <SelectItem value="10">10A</SelectItem>
                          <SelectItem value="15">15A</SelectItem>
                          <SelectItem value="20">20A</SelectItem>
                          <SelectItem value="25">25A</SelectItem>
                          <SelectItem value="30">30A</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Battery Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          setVoltage(v);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, voltage: v }
                          });
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                      <SelectContent>
                        {getAvailableVoltages(selectedComponent.type).map((v) => (
                          <SelectItem key={v} value={v.toString()}>
                            {v}V
                          </SelectItem>
                        ))}
                      </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="charger-ac-input">Rated AC Input Current (A)</Label>
                      <Input id="charger-ac-input" type="number" min="0" step="0.1"
                        value={selectedComponent.properties.acInputAmps ?? ''}
                        onChange={e => onUpdateComponent?.(selectedComponent.id, {properties: {...selectedComponent.properties,
                          acInputAmps: e.target.value === '' ? undefined : Number(e.target.value)}})} />
                      <p className="text-xs text-muted-foreground">Enter the maximum AC input current from the charger label or datasheet. The charge current above is its DC output.</p>
                      <Label>AC Input Voltage</Label>
                      <Select value={String(selectedComponent.properties.acVoltage ?? 120)} onValueChange={v => onUpdateComponent?.(selectedComponent.id,
                        {properties: {...selectedComponent.properties, acVoltage:Number(v)}})}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{[110,120,220,230,240].map(v => <SelectItem key={v} value={String(v)}>{v}V AC</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Charge Power: {(current || 15) * voltage}W
                    </div>
                  </div>
                )}

                {/* Orion DC-DC Charger-specific properties */}
                {selectedComponent.type === 'orion-dc-dc' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">DC-DC Charger Specifications</h3>
                    <div className="space-y-2">
                      <Label>Charge Current (A)</Label>
                      <Select
                        value={(current || 30).toString()}
                        onValueChange={(value) => {
                          const amps = parseInt(value);
                          setCurrent(amps);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, amps, current: amps }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select charge current" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="12">12A</SelectItem>
                          <SelectItem value="18">18A</SelectItem>
                          <SelectItem value="30">30A</SelectItem>
                          <SelectItem value="50">50A</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Typical Orion-Tr Smart models: 12A, 18A, 30A, 50A
                    </div>
                  </div>
                )}

                {/* Battery Protect-specific properties */}
                {selectedComponent.type === 'battery-protect' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Battery Protect Specifications</h3>
                    <div className="space-y-2">
                      <Label>Current Rating (A)</Label>
                      <Select
                        value={(current || 100).toString()}
                        onValueChange={(value) => {
                          const amps = parseInt(value);
                          setCurrent(amps);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, amps, current: amps }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select current rating" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="65">65A</SelectItem>
                          <SelectItem value="100">100A</SelectItem>
                          <SelectItem value="220">220A</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Protects loads from over-discharge and over-current
                    </div>
                  </div>
                )}

                {/* Phoenix Inverter-specific properties */}
                {selectedComponent.type === 'phoenix-inverter' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Phoenix Inverter Specifications</h3>
                    <div className="space-y-2">
                      <Label>Power Rating (W)</Label>
                      <Select
                        value={(inverterWatts || 1200).toString()}
                        onValueChange={(value) => {
                          const w = parseInt(value);
                          setInverterWatts(w);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, watts: w, powerRating: w }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select power rating" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="375">375W</SelectItem>
                          <SelectItem value="500">500W</SelectItem>
                          <SelectItem value="800">800W</SelectItem>
                          <SelectItem value="1200">1200W</SelectItem>
                          <SelectItem value="1600">1600W</SelectItem>
                          <SelectItem value="2000">2000W</SelectItem>
                          <SelectItem value="3000">3000W</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Input Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          setVoltage(v);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, voltage: v }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableVoltages(selectedComponent.type).map((v) => (
                            <SelectItem key={v} value={v.toString()}>
                              {v}V DC
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <ACOutputVoltageField
                      component={selectedComponent}
                      onUpdateComponent={onUpdateComponent}
                      onSaved={triggerSaveFeedback}
                    />
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                      Max DC Current: {Math.ceil((inverterWatts || 1200) / voltage * 1.25)}A (with 25% safety margin)
                    </div>
                  </div>
                )}

                {/* Bus bar properties - calculated from connected components */}
                {(selectedComponent.type === 'busbar-positive' || selectedComponent.type === 'busbar-negative') && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Bus Bar Specifications</h3>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                      Bus bar current and power are automatically calculated from connected components.
                    </div>
                    {(() => {
                      const totals = calculateBusBarTotals(selectedComponent.id, selectedComponent.type, wires, components);
                      return (
                        <>
                          <div className="space-y-2">
                            <Label>System Voltage (V)</Label>
                            <div className="text-sm font-mono bg-muted p-2 rounded">
                              {totals.voltage}V
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label>Total Current (A)</Label>
                            <div className="text-sm font-mono bg-muted p-2 rounded">
                              {totals.totalCurrent.toFixed(1)}A
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label>Total Power (W)</Label>
                            <div className="text-sm font-mono bg-muted p-2 rounded">
                              {totals.totalWatts.toFixed(0)}W
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* Generic component properties (for other component types) */}
                {/* MultiPlus Inverter/Charger properties */}
                {(selectedComponent.type === 'multiplus' || selectedComponent.type === 'quattro') && (() => {
                  const inverterDC = calculateInverterDCInput(selectedComponent.id, wires, components, voltage);
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">{selectedComponent.type === 'quattro' ? 'Quattro' : 'MultiPlus'} Specifications</h3>
                      <div className="space-y-2">
                        <Label>AC Output Rating (W)</Label>
                        <Input
                          type="number"
                          value={inverterWatts}
                          onChange={(e) => {
                            const w = parseInt(e.target.value) || 0;
                            setInverterWatts(w);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, watts: w, powerRating: w }
                            });
                            triggerSaveFeedback();
                          }}
                          step="100"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>DC Input Voltage (V)</Label>
                        <Select
                          value={voltage.toString()}
                          onValueChange={(value) => {
                            const v = parseInt(value);
                            handleVoltageChange(v);
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {getAvailableVoltages(selectedComponent.type).map(v => (
                              <SelectItem key={v} value={v.toString()}>{v}V</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <ACOutputVoltageField
                        component={selectedComponent}
                        onUpdateComponent={onUpdateComponent}
                        onSaved={triggerSaveFeedback}
                      />
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        Max DC Current: {Math.ceil((inverterWatts || 3000) / voltage * 1.25)}A (with 25% safety margin)
                      </div>
                      <Separator />
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        <div className="font-medium mb-1">Reviewed DC input demand</div>
                      {inverterDC.reason ? <div>{inverterDC.reason}</div> : <>
                        {inverterDC.acLoadWatts > 0 && <div>Total AC Loads: {inverterDC.acLoadWatts.toFixed(0)}W @ {inverterDC.acVoltage}V</div>}
                        <div>DC Input Power: {inverterDC.dcInputWatts.toFixed(0)}W</div>
                        <div>DC Input Current: {inverterDC.dcInputCurrent.toFixed(1)}A @ {voltage}V</div>
                      </>}
                      </div>
                    </div>
                  );
                })()}

                {/* AC Distribution Panel - calculated from connected AC loads */}
                {selectedComponent.type === 'ac-panel' && (() => {
                  // Calculate total AC loads connected to this panel
                  const panelWires = wires.filter(
                    w => (w.fromComponentId === selectedComponent.id || w.toComponentId === selectedComponent.id) &&
                         w.polarity === "hot" // Only count from hot wires
                  );
                  
                  let totalACWatts = 0;
                  let acVoltage = 120;
                  const visitedLoads = new Set<string>();
                  
                  for (const wire of panelWires) {
                    const otherCompId = wire.fromComponentId === selectedComponent.id 
                      ? wire.toComponentId 
                      : wire.fromComponentId;
                    
                    if (!visitedLoads.has(otherCompId)) {
                      visitedLoads.add(otherCompId);
                      const otherComp = components.find(c => c.id === otherCompId);
                      if (otherComp && otherComp.type === "ac-load") {
                        const loadWatts = (otherComp.properties?.watts || otherComp.properties?.power || 0) as number;
                        totalACWatts += loadWatts;
                        const loadVoltage = otherComp.properties?.acVoltage || otherComp.properties?.voltage || 120;
                        if (loadVoltage !== 120) acVoltage = loadVoltage;
                      }
                    }
                  }
                  
                  const totalACCurrent = acVoltage > 0 ? totalACWatts / acVoltage : 0;
                  
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">AC Distribution Panel Specifications</h3>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                        AC panel current and power are automatically calculated from connected AC loads.
                      </div>
                      <div className="space-y-2">
                        <Label>AC Voltage (V)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {acVoltage}V AC
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Total Current (A)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {totalACCurrent.toFixed(1)}A
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Total Power (W)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {totalACWatts.toFixed(0)}W
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* DC Distribution Panel - calculated from connected DC loads */}
                {selectedComponent.type === 'dc-panel' && (() => {
                  // Calculate total DC loads connected to this panel
                  // Only count from positive wires to avoid double-counting (similar to AC panel counting only hot wires)
                  const panelWires = wires.filter(
                    w => (w.fromComponentId === selectedComponent.id || w.toComponentId === selectedComponent.id) &&
                         w.polarity === "positive" // Only count from positive wires
                  );
                  
                  let totalDCWatts = 0;
                  let dcVoltage = 12; // Default
                  const visitedLoads = new Set<string>();
                  
                  for (const wire of panelWires) {
                    const otherCompId = wire.fromComponentId === selectedComponent.id 
                      ? wire.toComponentId 
                      : wire.fromComponentId;
                    
                    if (!visitedLoads.has(otherCompId)) {
                      visitedLoads.add(otherCompId);
                      const otherComp = components.find(c => c.id === otherCompId);
                      if (otherComp && otherComp.type === "dc-load") {
                        const loadWatts = (otherComp.properties?.watts || otherComp.properties?.power || 0) as number;
                        totalDCWatts += loadWatts;
                        const loadVoltage = otherComp.properties?.voltage || 12;
                        if (loadVoltage !== 12) dcVoltage = loadVoltage;
                      }
                    }
                  }
                  
                  const totalDCCurrent = dcVoltage > 0 ? totalDCWatts / dcVoltage : 0;
                  
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">DC Distribution Panel Specifications</h3>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                        DC panel current and power are automatically calculated from connected DC loads.
                      </div>
                      <div className="space-y-2">
                        <Label>DC Voltage (V)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {dcVoltage}V DC
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Total Current (A)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {totalDCCurrent.toFixed(1)}A
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Total Power (W)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {totalDCWatts.toFixed(0)}W
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* SmartShunt - show calculated current (read-only) */}
                {selectedComponent.type === 'smartshunt' && (() => {
                  const shuntCurrent = calculateSmartShuntCurrent(selectedComponent.id, wires, components);
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">SmartShunt Specifications</h3>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                        SmartShunt measures current flowing through it. Current is automatically calculated from connected loads.
                      </div>
                      <div className="space-y-2">
                        <Label>System Voltage (V)</Label>
                        <Select
                          value={voltage.toString()}
                          onValueChange={(value) => {
                            const v = parseInt(value);
                            handleVoltageChange(v);
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select voltage" />
                          </SelectTrigger>
                          <SelectContent>
                            {getAvailableVoltages(selectedComponent.type).map((v) => (
                              <SelectItem key={v} value={v.toString()}>
                                {v}V DC
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Current Through Shunt (A)</Label>
                        <div className="text-sm font-mono bg-muted p-2 rounded">
                          {shuntCurrent.toFixed(1)}A
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Calculated from connected loads
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Fuse - show calculated current and compare to rating */}
                {selectedComponent.type === 'fuse' && (() => {
                  const fuseCurrent = getThroughCurrent(selectedComponent.id);
                  const fuseType = getFuseType(selectedComponent);
                  const fuseSpec = FUSE_TYPES[fuseType];
                  const fuseRating = selectedComponent.properties?.fuseRating || selectedComponent.properties?.amps || fuseSpec.ratings[0];
                  const suggestedType = suggestFuseType(fuseCurrent, false);
                  const utilizationPercent = fuseRating > 0 ? (fuseCurrent / fuseRating) * 100 : 0;
                  const isOverrated = fuseCurrent > fuseRating;
                  const isNearLimit = utilizationPercent > 80;
                  
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">Fuse Specifications</h3>
                      <div className="space-y-2">
                        <Label>Fuse Type</Label>
                        <Select
                          value={fuseType}
                          onValueChange={(value) => {
                            const nextType = value as FuseType;
                            // Keep the rating valid for the new family: reuse it
                            // if it exists, otherwise pick the closest size up.
                            const ratings = FUSE_TYPES[nextType].ratings;
                            const nextRating = ratings.includes(fuseRating)
                              ? fuseRating
                              : (smallestRatingFor(nextType, fuseRating) ?? ratings[ratings.length - 1]);
                            setFuseRating(nextRating);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: {
                                ...selectedComponent.properties,
                                fuseType: nextType,
                                fuseRating: nextRating,
                                amps: nextRating,
                              },
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger data-testid="select-fuse-type">
                            <SelectValue placeholder="Select fuse type" />
                          </SelectTrigger>
                          <SelectContent>
                            {(Object.keys(FUSE_TYPES) as FuseType[]).map((t) => (
                              <SelectItem key={t} value={t}>{FUSE_TYPES[t].label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <div className="text-xs text-muted-foreground">{fuseSpec.description}</div>
                        {fuseCurrent > 0 && suggestedType !== fuseType && (
                          <div className="text-xs text-yellow-600">
                            For {fuseCurrent.toFixed(0)}A a {FUSE_TYPES[suggestedType].label} fuse is the usual choice.
                          </div>
                        )}
                      </div>
                      <div className="space-y-2">
                        <Label>Fuse Rating (A)</Label>
                        <Select
                          value={fuseRating.toString()}
                          onValueChange={(value) => {
                            const r = parseFloat(value);
                            setFuseRating(r);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, fuseRating: r, amps: r }
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select fuse rating" />
                          </SelectTrigger>
                          <SelectContent>
                            {fuseSpec.ratings.map((rating) => (
                              <SelectItem key={rating} value={rating.toString()}>
                                {rating}A
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Current Through Fuse (A)</Label>
                        <div className={`text-sm font-mono p-2 rounded ${
                          isOverrated ? 'bg-destructive/20 text-destructive' : 
                          isNearLimit ? 'bg-yellow-500/20 text-yellow-600' : 
                          'bg-muted'
                        }`}>
                          {fuseCurrent.toFixed(1)}A
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Calculated from connected loads
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Utilization</Label>
                        <div className={`text-sm font-mono p-2 rounded ${
                          isOverrated ? 'bg-destructive/20 text-destructive' : 
                          isNearLimit ? 'bg-yellow-500/20 text-yellow-600' : 
                          'bg-muted'
                        }`}>
                          {utilizationPercent.toFixed(1)}% ({fuseCurrent.toFixed(1)}A / {fuseRating}A)
                        </div>
                        {isOverrated && (
                          <div className="text-xs text-destructive font-medium">
                            ⚠️ Current exceeds fuse rating! Fuse will blow.
                          </div>
                        )}
                        {isNearLimit && !isOverrated && (
                          <div className="text-xs text-yellow-600 font-medium">
                            ⚠️ Near fuse rating limit. Consider larger fuse.
                          </div>
                        )}
                        {!isOverrated && !isNearLimit && (
                          <div className="text-xs text-muted-foreground">
                            ✓ Fuse rating is sufficient
                          </div>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        {fuseSpec.label}: {fuseSpec.interruptCapacity.toLocaleString()}A interrupt capacity.
                        {fuseSpec.suitableForLithiumMain
                          ? ' Suitable as the main battery fuse on a lithium bank.'
                          : ' Use a Class T or MRBF fuse for the main battery connection on a lithium bank.'}
                      </div>
                    </div>
                  );
                })()}

                {/* DC circuit breaker - resettable branch protection */}
                {selectedComponent.type === 'dc-breaker' && (() => {
                  const breakerCurrent = getThroughCurrent(selectedComponent.id);
                  const breakerRating = selectedComponent.properties?.amps || selectedComponent.properties?.rating || 50;
                  const overloaded = breakerCurrent > breakerRating;
                  const nearLimit = breakerRating > 0 && breakerCurrent / breakerRating > 0.8;

                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">DC Breaker Specifications</h3>
                      <div className="space-y-2">
                        <Label>Breaker Rating (A)</Label>
                        <Select
                          value={breakerRating.toString()}
                          onValueChange={(value) => {
                            const r = parseInt(value);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, amps: r, rating: r }
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger data-testid="select-dc-breaker-rating">
                            <SelectValue placeholder="Select rating" />
                          </SelectTrigger>
                          <SelectContent>
                            {DC_BREAKER_RATINGS.map((r) => (
                              <SelectItem key={r} value={r.toString()}>{r}A</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Current Through Breaker (A)</Label>
                        <div className={`text-sm font-mono p-2 rounded ${
                          overloaded ? 'bg-destructive/20 text-destructive' :
                          nearLimit ? 'bg-yellow-500/20 text-yellow-600' :
                          'bg-muted'
                        }`}>
                          {breakerCurrent.toFixed(1)}A
                        </div>
                        {overloaded && (
                          <div className="text-xs text-destructive font-medium">
                            ⚠️ Current exceeds breaker rating - it will trip.
                          </div>
                        )}
                        {nearLimit && !overloaded && (
                          <div className="text-xs text-yellow-600 font-medium">
                            ⚠️ Near the breaker rating. Consider the next size up.
                          </div>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        A DC breaker protects a branch circuit (DC panel feed, MPPT, windlass) and
                        doubles as a disconnect. For the main battery connection on a lithium bank,
                        use a Class T or MRBF fuse instead - breakers rarely have the interrupt
                        capacity for a lithium short circuit.
                      </div>
                    </div>
                  );
                })()}

                {/* AC circuit breaker - shore main or branch protection */}
                {selectedComponent.type === 'ac-breaker' && (() => {
                  const acBreakerRating = selectedComponent.properties?.amps || selectedComponent.properties?.rating || 30;
                  const poles = selectedComponent.properties?.poles || 2;

                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">AC Breaker Specifications</h3>
                      <div className="space-y-2">
                        <Label>Breaker Rating (A)</Label>
                        <Select
                          value={acBreakerRating.toString()}
                          onValueChange={(value) => {
                            const r = parseInt(value);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, amps: r, rating: r }
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger data-testid="select-ac-breaker-rating">
                            <SelectValue placeholder="Select rating" />
                          </SelectTrigger>
                          <SelectContent>
                            {AC_BREAKER_RATINGS.map((r) => (
                              <SelectItem key={r} value={r.toString()}>{r}A</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Poles</Label>
                        <Select
                          value={poles.toString()}
                          onValueChange={(value) => {
                            const pcount = parseInt(value);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, poles: pcount }
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select poles" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1">1-pole (hot only)</SelectItem>
                            <SelectItem value="2">2-pole (hot + neutral, or both 120V legs)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <ACOutputVoltageField
                        component={selectedComponent}
                        onUpdateComponent={onUpdateComponent}
                        onSaved={triggerSaveFeedback}
                      />
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        Use a 2-pole breaker for a shore power main and for any 240V split-phase
                        circuit, so both conductors break together.
                      </div>
                    </div>
                  );
                })()}

                {/* Shore Power properties */}
                {selectedComponent.type === 'shore-power' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Shore Power Specifications</h3>
                    <div className="space-y-2">
                      <Label>AC Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          handleVoltageChange(v);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="120">120V AC</SelectItem>
                          <SelectItem value="240">240V AC (split phase)</SelectItem>
                          <SelectItem value="230">230V AC</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Maximum Current (A)</Label>
                      <Select
                        value={(selectedComponent.properties?.maxAmps || 30).toString()}
                        onValueChange={(value) => {
                          const amps = parseInt(value);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, maxAmps: amps, voltage }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select current rating" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="30">30A</SelectItem>
                          <SelectItem value="50">50A</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {/* Transfer Switch properties */}
                {selectedComponent.type === 'transfer-switch' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Transfer Switch Specifications</h3>
                    <div className="space-y-2">
                      <Label>Switch Type</Label>
                      <Select
                        value={selectedComponent.properties?.switchType || 'manual'}
                        onValueChange={(value) => {
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, switchType: value }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select switch type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="manual">Manual</SelectItem>
                          <SelectItem value="automatic">Automatic</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {selectedComponent.properties?.switchType === 'automatic' && (
                      <div className="space-y-2">
                        <Label>Priority Source</Label>
                        <Select
                          value={selectedComponent.properties?.priority || 'source1'}
                          onValueChange={(value) => {
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, priority: value }
                            });
                            triggerSaveFeedback();
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select priority" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="source1">Source 1 (e.g., Inverter)</SelectItem>
                            <SelectItem value="source2">Source 2 (e.g., Shore Power)</SelectItem>
                          </SelectContent>
                        </Select>
                        <div className="text-xs text-muted-foreground">
                          Automatic switches will use this source when available
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Solar Panel - PV voltage (Vmp) */}
                {selectedComponent.type === 'solar-panel' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Solar Panel Specifications</h3>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                      Solar panels use PV voltage (Vmp - Maximum Power Voltage), not system DC voltage. The MPPT controller converts PV voltage to system voltage.
                    </div>
                    <div className="space-y-2">
                      <Label>PV Voltage (Vmp)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          handleVoltageChange(v);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select PV voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableVoltages('solar-panel').map((v) => (
                            <SelectItem key={v} value={v.toString()}>
                              {v}V PV (Vmp)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Power (W)</Label>
                      <Input
                        type="number"
                        value={watts}
                        data-testid="input-power"
                        onChange={(e) => handleWattsChange(parseFloat(e.target.value))}
                        step="10"
                      />
                    </div>
                    {watts > 0 && voltage > 0 && (
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        Current at Vmp: {(watts / voltage).toFixed(1)}A
                      </div>
                    )}
                    {(['isc', 'voc'] as const).map((rating) => (
                      <div className="space-y-2" key={rating}>
                        <Label htmlFor={`panel-${rating}`}>{rating === 'isc' ? 'Short-circuit current (Isc, A)' : 'Open-circuit voltage (Voc, V)'}</Label>
                        <Input
                          id={`panel-${rating}`}
                          type="number"
                          min="0"
                          step="0.1"
                          placeholder="From panel datasheet"
                          value={selectedComponent.properties?.[rating] ?? ''}
                          onChange={(e) => {
                            const value = e.target.value === '' ? undefined : Number(e.target.value);
                            if (value !== undefined && (!Number.isFinite(value) || value < 0)) return;
                            onUpdateComponent?.(selectedComponent.id, { properties: { ...selectedComponent.properties, [rating]: value } });
                            triggerSaveFeedback();
                          }}
                        />
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">Isc sets the PV conductor sizing current. Voc checks the MPPT input voltage limit. Without these ratings, sizing is provisional and open-circuit voltage is unverified.</p>
                  </div>
                )}

                {/* Alternator - Vehicle charging source */}
                {selectedComponent.type === 'alternator' && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Alternator Specifications</h3>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-2">
                      Vehicle alternator charges the starter battery while engine runs. Use an Orion DC-DC charger to safely charge house battery from alternator.
                    </div>
                    <div className="space-y-2">
                      <Label>System Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          handleVoltageChange(v);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="12">12V (Cars, small trucks)</SelectItem>
                          <SelectItem value="24">24V (Large trucks, buses)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Output Current (A)</Label>
                      <Select
                        value={(current || 100).toString()}
                        onValueChange={(value) => {
                          const amps = parseInt(value);
                          setCurrent(amps);
                          onUpdateComponent?.(selectedComponent.id, {
                            properties: { ...selectedComponent.properties, amps, current: amps, voltage }
                          });
                          triggerSaveFeedback();
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select output current" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="60">60A (Small alternator)</SelectItem>
                          <SelectItem value="80">80A (Standard)</SelectItem>
                          <SelectItem value="100">100A (Standard+)</SelectItem>
                          <SelectItem value="120">120A (High output)</SelectItem>
                          <SelectItem value="150">150A (High output+)</SelectItem>
                          <SelectItem value="180">180A (Heavy duty)</SelectItem>
                          <SelectItem value="200">200A (Heavy duty+)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="text-xs text-muted-foreground bg-muted p-2 rounded space-y-1">
                      <p className="font-medium">Charging Estimates (typical driving):</p>
                      <p>• City driving: {Math.round((current || 100) * 0.3)}A avg (~{Math.round((current || 100) * 0.3 * voltage)}W)</p>
                      <p>• Highway driving: {Math.round((current || 100) * 0.6)}A avg (~{Math.round((current || 100) * 0.6 * voltage)}W)</p>
                      <p>• Idle: {Math.round((current || 100) * 0.15)}A avg (~{Math.round((current || 100) * 0.15 * voltage)}W)</p>
                      <p className="text-[10px] text-muted-foreground pt-1">Note: Actual output varies with RPM, temperature, and electrical load.</p>
                    </div>
                  </div>
                )}

                {['lynx-distributor','lynx-class-t-power-in'].includes(selectedComponent.type) && <div className="space-y-2">
                  <Label htmlFor="lynx-fuse-rating">Fuse rating for all slots (A)</Label>
                  <Input id="lynx-fuse-rating" type="number" min="1" value={selectedComponent.properties?.fuseRating ?? ''} onChange={e=>onUpdateComponent?.(selectedComponent.id,{properties:{...selectedComponent.properties,fuseRating:Number(e.target.value)}})} />
                  <div className="grid grid-cols-4 gap-2">
                    {(selectedComponent.type==='lynx-class-t-power-in'?[1,2]:[1,2,3,4]).map(n=>{
                      const slot=`fuse-${n}`;
                      return <div key={slot} className="space-y-1">
                        <Label htmlFor={`lynx-${slot}`} className="text-xs">F{n} (A)</Label>
                        <Input id={`lynx-${slot}`} type="number" min="1" placeholder={String(lynxSlotRating(selectedComponent,slot).amps ?? '')} value={selectedComponent.properties?.fuseRatings?.[slot] ?? ''} onChange={e=>{
                          const {[slot]:_removed,...others}=selectedComponent.properties?.fuseRatings ?? {};
                          const amps=Number(e.target.value);
                          onUpdateComponent?.(selectedComponent.id,{properties:{...selectedComponent.properties,fuseRatings:amps>0?{...others,[slot]:amps}:others}});
                        }} />
                      </div>;
                    })}
                  </div>
                  <p className="text-sm text-muted-foreground">{selectedComponent.type==='lynx-class-t-power-in'?'Two Class-T holders; use 225, 250, 300, 350 or 400A fuses.':'Four MEGA fuse holders.'} Fuses are separate items. Leave a slot empty to use the rating above. The design review works out the right fuse for each slot from its cable and current. Join adjacent modules through their busbar terminals.</p>
                </div>}
                {selectedComponent.type==='gx-touch' && <div className="space-y-2"><Label htmlFor="gx-display-model">Display model</Label><Select value={selectedComponent.properties?.model==='GX Touch 70' || /GX Touch 70/i.test(selectedComponent.name)?'GX Touch 70':'GX Touch 50'} onValueChange={model=>onUpdateComponent?.(selectedComponent.id,{name:`${model} Display`,properties:{...selectedComponent.properties,model}})}><SelectTrigger id="gx-display-model"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="GX Touch 50">GX Touch 50 — 5 inch</SelectItem><SelectItem value="GX Touch 70">GX Touch 70 — 7 inch</SelectItem></SelectContent></Select></div>}
                {['gx-touch', 'tank-sender'].includes(selectedComponent.type) && <p className="text-sm text-muted-foreground">{selectedComponent.type === 'gx-touch' ? 'Connect both HDMI and USB power to the Cerbo GX. Select the display model above.' : 'Two-wire resistive sender only. Connect signal and return to the same Cerbo tank input pair; verify resistance range and calibration in the manufacturer manual.'}</p>}
                {/* Switch / disconnect: current is calculated from the circuit, not entered */}
                {selectedComponent.type === 'switch' && (() => {
                  const switchCurrent = getThroughCurrent(selectedComponent.id);
                  return (
                    <div className="space-y-4">
                      <h3 className="text-sm font-medium">Switch Specifications</h3>
                      <div className="space-y-2">
                        <Label>Current Through Switch (A)</Label>
                        <div className="text-sm font-mono p-2 rounded bg-muted">
                          {switchCurrent.toFixed(1)}A
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Calculated from connected loads
                        </div>
                      </div>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        Make sure the switch's rated current is at least this value.
                      </div>
                    </div>
                  );
                })()}

                {!['gx-touch', 'tank-sender', 'battery', 'inverter', 'fuse', 'switch', 'mppt', 'blue-smart-charger', 'orion-dc-dc', 'battery-protect', 'phoenix-inverter', 'multiplus', 'busbar-positive', 'busbar-negative', 'ac-panel', 'dc-panel', 'smartshunt', 'shore-power', 'transfer-switch', 'solar-panel', 'alternator', 'dc-breaker', 'ac-breaker'].includes(selectedComponent.type) && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-medium">Specifications</h3>
                    <div className="space-y-2">
                      <Label>Voltage (V)</Label>
                      <Select
                        value={voltage.toString()}
                        onValueChange={(value) => {
                          const v = parseInt(value);
                          handleVoltageChange(v);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select voltage" />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableVoltages(selectedComponent.type).map((v) => (
                            <SelectItem key={v} value={v.toString()}>
                              {v}V {selectedComponent.type === 'ac-load' ? 'AC' : selectedComponent.type === 'solar-panel' ? 'PV (Vmp)' : 'DC'}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Current (A)</Label>
                      <Input
                        type="number"
                        value={current}
                        data-testid="input-current"
                        onChange={(e) => handleCurrentChange(parseFloat(e.target.value))}
                        step="0.1"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Power (W)</Label>
                      <Input
                        type="number"
                        value={watts}
                        data-testid="input-power"
                        onChange={(e) => handleWattsChange(parseFloat(e.target.value))}
                        step="1"
                      />
                    </div>
                    {selectedComponent.type === 'dc-load' && <div className="space-y-2"><Label htmlFor="peak-load-current">Peak / maximum duty current (A)</Label><Input id="peak-load-current" type="number" min="0" step="0.1" value={selectedComponent.properties.peakAmps ?? ''} onChange={e => onUpdateComponent?.(selectedComponent.id, {properties:{...selectedComponent.properties,peakAmps:e.target.value === '' ? undefined : Number(e.target.value)}})} /><p className="text-xs text-muted-foreground">The wire check uses the largest declared duty. Daily hours affect energy estimates separately. Motor starting transients still need manufacturer review.</p></div>}
                    {/* Daily Hours input for loads */}
                    {(selectedComponent.type === 'dc-load' || selectedComponent.type === 'ac-load') && (
                      <div className="space-y-2">
                        <Label>Daily Running Hours</Label>
                        <Input
                          type="number"
                          value={dailyHours}
                          data-testid="input-daily-hours"
                          onChange={(e) => {
                            const hours = parseFloat(e.target.value) || 0;
                            setDailyHours(hours);
                            onUpdateComponent?.(selectedComponent.id, {
                              properties: { ...selectedComponent.properties, dailyHours: hours }
                            });
                            triggerSaveFeedback();
                          }}
                          min="0"
                          max="24"
                          step="0.5"
                        />
                        <div className="text-xs text-muted-foreground">
                          Hours per day this load runs (0-24). Used for runtime estimates.
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center text-muted-foreground py-8">
                <Settings className="h-12 w-12 mx-auto mb-3 opacity-20" />
                <p className="text-sm">Select a component to view properties</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="calculations" className="p-4 space-y-4 mt-0 pr-2">
            {(() => {
              // When component is selected, show all connected wires
              if (selectedComponent && !selectedWire) {
                const connectedWires = wires.filter(
                  w => w.fromComponentId === selectedComponent.id || w.toComponentId === selectedComponent.id
                );

                if (connectedWires.length === 0) {
                  return (
                    <div className="text-center text-muted-foreground py-8">
                      <Calculator className="h-12 w-12 mx-auto mb-3 opacity-20" />
                      <p className="text-sm">No wires connected to this component</p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-sm font-medium mb-2">Connected Wires ({connectedWires.length})</h3>
                      <div className="text-xs text-muted-foreground bg-muted p-2 rounded mb-3">
                        Click a wire to view detailed calculations
                      </div>
                    </div>
                    <div className="space-y-3">
                      {connectedWires.map((wire) => {
                        const calc = wireCalculations[wire.id];
                        const otherComponentId = wire.fromComponentId === selectedComponent.id 
                          ? wire.toComponentId 
                          : wire.fromComponentId;
                        const otherComponent = components.find(c => c.id === otherComponentId);
                        const otherComponentName = otherComponent?.name || otherComponentId;

                        return (
                          <div
                            key={wire.id}
                            className="border rounded-lg p-3 space-y-2 cursor-pointer hover:bg-muted/50 transition-colors"
                            onClick={() => {
                              onWireSelect?.(wire);
                            }}
                          >
                            <div className="flex justify-between items-start">
                              <div className="flex-1">
                                <div className="text-sm font-medium">
                                  {selectedComponent.name} → {otherComponentName}
                                </div>
                                <div className="text-xs text-muted-foreground mt-1">
                                  {wire.polarity} • {formatWireLength(wire.length, lengthUnit)}
                                </div>
                              </div>
                              {wire.gauge && (
                                <Badge 
                                  variant={calc && calc.status === "error" ? "destructive" : calc && calc.status === "warning" ? "secondary" : "default"}
                                  className="ml-2"
                                >
                                  {wire.gauge}
                                </Badge>
                              )}
                            </div>
                            {calc ? (
                              <div className="grid grid-cols-2 gap-2 mt-2 text-xs">
                                <div>
                                  <span className="text-muted-foreground">Current:</span>{" "}
                                  <span className="font-mono">
                                    {calc.current != null ? calc.current.toFixed(1) : '—'}A
                                  </span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Voltage Drop:</span>{" "}
                                  <span className={`font-mono ${
                                    (() => {
                                      // Calculate voltage drop for actual wire gauge
                                      if (wire.gauge && calc.current != null && calc.length != null && calc.voltage != null) {
                                        const WIRE_DATA: Record<string, { resistance: number }> = {
                                          "18 AWG": { resistance: 6.385 },
                                          "16 AWG": { resistance: 4.016 },
                                          "14 AWG": { resistance: 2.525 },
                                          "12 AWG": { resistance: 1.588 },
                                          "10 AWG": { resistance: 0.9989 },
                                          "8 AWG": { resistance: 0.6282 },
                                          "6 AWG": { resistance: 0.3951 },
                                          "4 AWG": { resistance: 0.2485 },
                                          "2 AWG": { resistance: 0.1563 },
                                          "1 AWG": { resistance: 0.1240 },
                                          "1/0 AWG": { resistance: 0.0983 },
                                          "2/0 AWG": { resistance: 0.0779 },
                                          "3/0 AWG": { resistance: 0.0618 },
                                          "4/0 AWG": { resistance: 0.0490 },
                                        };
                                        const wireData = WIRE_DATA[wire.gauge];
                                        if (wireData) {
                                          const resistancePerFoot = wireData.resistance / 1000;
                                          const voltageDrop = 2 * calc.current * resistancePerFoot * calc.length;
                                          const voltageDropPercent = (voltageDrop / calc.voltage) * 100;
                                          return voltageDropPercent;
                                        }
                                      }
                                      return calc.voltageDropPercent ?? calc.voltageDrop ?? 0;
                                    })() > 3 
                                      ? "text-destructive" 
                                      : (() => {
                                        if (wire.gauge && calc.current != null && calc.length != null && calc.voltage != null) {
                                          const WIRE_DATA: Record<string, { resistance: number }> = {
                                            "18 AWG": { resistance: 6.385 },
                                            "16 AWG": { resistance: 4.016 },
                                            "14 AWG": { resistance: 2.525 },
                                            "12 AWG": { resistance: 1.588 },
                                            "10 AWG": { resistance: 0.9989 },
                                            "8 AWG": { resistance: 0.6282 },
                                            "6 AWG": { resistance: 0.3951 },
                                            "4 AWG": { resistance: 0.2485 },
                                            "2 AWG": { resistance: 0.1563 },
                                            "1 AWG": { resistance: 0.1240 },
                                            "1/0 AWG": { resistance: 0.0983 },
                                            "2/0 AWG": { resistance: 0.0779 },
                                            "3/0 AWG": { resistance: 0.0618 },
                                            "4/0 AWG": { resistance: 0.0490 },
                                          };
                                          const wireData = WIRE_DATA[wire.gauge];
                                          if (wireData) {
                                            const resistancePerFoot = wireData.resistance / 1000;
                                            const voltageDrop = 2 * calc.current * resistancePerFoot * calc.length;
                                            const voltageDropPercent = (voltageDrop / calc.voltage) * 100;
                                            return voltageDropPercent;
                                          }
                                        }
                                        return calc.voltageDropPercent ?? calc.voltageDrop ?? 0;
                                      })() > 2.5 
                                        ? "text-amber-600 dark:text-amber-400" 
                                        : "text-chart-2"
                                  }`}>
                                    {(() => {
                                      // Calculate voltage drop for actual wire gauge
                                      if (wire.gauge && calc.current != null && calc.length != null && calc.voltage != null) {
                                        const WIRE_DATA: Record<string, { resistance: number }> = {
                                          "18 AWG": { resistance: 6.385 },
                                          "16 AWG": { resistance: 4.016 },
                                          "14 AWG": { resistance: 2.525 },
                                          "12 AWG": { resistance: 1.588 },
                                          "10 AWG": { resistance: 0.9989 },
                                          "8 AWG": { resistance: 0.6282 },
                                          "6 AWG": { resistance: 0.3951 },
                                          "4 AWG": { resistance: 0.2485 },
                                          "2 AWG": { resistance: 0.1563 },
                                          "1 AWG": { resistance: 0.1240 },
                                          "1/0 AWG": { resistance: 0.0983 },
                                          "2/0 AWG": { resistance: 0.0779 },
                                          "3/0 AWG": { resistance: 0.0618 },
                                          "4/0 AWG": { resistance: 0.0490 },
                                        };
                                        const wireData = WIRE_DATA[wire.gauge];
                                        if (wireData) {
                                          const resistancePerFoot = wireData.resistance / 1000;
                                          const voltageDrop = 2 * calc.current * resistancePerFoot * calc.length;
                                          const voltageDropPercent = (voltageDrop / calc.voltage) * 100;
                                          return voltageDropPercent.toFixed(2);
                                        }
                                      }
                                      return ((calc.voltageDropPercent ?? calc.voltageDrop) != null) 
                                        ? (calc.voltageDropPercent ?? calc.voltageDrop ?? 0).toFixed(2) 
                                        : '—';
                                    })()}%
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="text-xs text-muted-foreground mt-2">
                                Calculating...
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              // When wire is selected, show detailed calculation
              if (selectedWire) {
                const calc = wireCalculation || wireCalculations[selectedWire.id];
                
                if (!calc) {
                  return (
                    <div className="text-center text-muted-foreground py-8">
                      <Calculator className="h-12 w-12 mx-auto mb-3 opacity-20" />
                      <p className="text-sm">Calculating wire sizing...</p>
                    </div>
                  );
                }

                // Debug: Log calculation details
                if (calc.status === "error" && calc.current && calc.current > 230) {
                  console.log("Wire calculation:", {
                    current: calc.current,
                    recommendedGauge: calc.recommendedGauge,
                    status: calc.status,
                    message: calc.message,
                    hasMessage: !!calc.message,
                    messageIncludesParallel: calc.message?.includes("parallel")
                  });
                }

                // Check if this wire is connected to an inverter DC terminal
                const fromComp = components.find(c => c.id === selectedWire.fromComponentId);
                const toComp = components.find(c => c.id === selectedWire.toComponentId);
                const isInverterDCWire = 
                  ((fromComp?.type === "multiplus" || fromComp?.type === "phoenix-inverter" || fromComp?.type === "quattro" || fromComp?.type === "inverter") &&
                   (selectedWire.fromTerminal === "dc-positive" || selectedWire.fromTerminal === "dc-negative")) ||
                  ((toComp?.type === "multiplus" || toComp?.type === "phoenix-inverter" || toComp?.type === "quattro" || toComp?.type === "inverter") &&
                   (selectedWire.toTerminal === "dc-positive" || selectedWire.toTerminal === "dc-negative"));
                
                const inverterId = isInverterDCWire 
                  ? (fromComp?.type === "multiplus" || fromComp?.type === "phoenix-inverter" || fromComp?.type === "quattro" || fromComp?.type === "inverter" ? fromComp.id : toComp?.id)
                  : null;
                
                const inverterDC = inverterId 
                  ? calculateInverterDCInput(inverterId, wires, components, calc.voltage || 12)
                  : null;

                return (
                  <div className="space-y-3">
                    {selectedComponent && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mb-2 -ml-2"
                        onClick={() => {
                          // Clear wire selection and restore component selection
                          if (onWireSelect) {
                            onWireSelect(null);
                          }
                          if (onComponentSelect && selectedComponent) {
                            onComponentSelect(selectedComponent);
                          }
                        }}
                      >
                        <ChevronLeft className="h-4 w-4 mr-1" />
                        Back to wires
                      </Button>
                    )}
                    
                    {inverterDC && inverterDC.dcInputWatts > 0 && (
                      <div className="border rounded-lg p-4 space-y-2 bg-muted/30">
                        <div className="flex items-center gap-2">
                          <Info className="h-4 w-4 text-primary" />
                          <h3 className="text-sm font-medium">Inverter DC Input Requirement</h3>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <span className="text-muted-foreground">AC Loads:</span>{" "}
                            <span className="font-mono">{inverterDC.acLoadWatts.toFixed(0)}W @ {inverterDC.acVoltage}V</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">DC Input Power:</span>{" "}
                            <span className="font-mono font-semibold">{inverterDC.dcInputWatts.toFixed(0)}W</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">DC Input Current:</span>{" "}
                            <span className="font-mono font-semibold">{inverterDC.dcInputCurrent.toFixed(1)}A</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Efficiency:</span>{" "}
                            <span className="font-mono">87.5%</span>
                          </div>
                        </div>
                        <div className="text-xs text-muted-foreground mt-2 pt-2 border-t">
                          This wire must carry {inverterDC.dcInputWatts.toFixed(0)}W ({inverterDC.dcInputCurrent.toFixed(1)}A) to power the inverter's AC loads.
                        </div>
                      </div>
                    )}
                    
                    <h3 className="text-sm font-medium">Wire Sizing Calculation</h3>

                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">Current</span>
                        <span className="font-mono font-medium">
                          {calc.current != null ? calc.current.toFixed(1) : '—'}A
                          {calc.parallelCount && calc.parallelCount > 1 && calc.totalCurrent && (
                            <span className="text-xs text-muted-foreground ml-2">
                              ({calc.totalCurrent.toFixed(1)}A total ÷ {calc.parallelCount} parallel)
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">Length</span>
                        <span className="font-mono font-medium">
                          {calc.length != null ? formatWireLength(calc.length, lengthUnit) : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">Voltage</span>
                        <span className="font-mono font-medium">
                          {calc.voltage != null ? calc.voltage : '—'}V
                        </span>
                      </div>
                      {selectedWire?.gauge && (
                        <div className="flex justify-between items-center">
                          <span className="text-sm text-muted-foreground">Current Gauge</span>
                          <span className="font-mono font-medium">{selectedWire.gauge}</span>
                        </div>
                      )}
                    </div>

                    <Separator />

                    <div className="space-y-2">
                      {calc.recommendedGauge && (
                        <>
                          <div className="flex justify-between items-center">
                            <span className="text-sm font-medium">Recommended Gauge</span>
                            <Badge variant={calc.status === "valid" ? "default" : "destructive"}>
                              {calc.recommendedGauge}
                            </Badge>
                          </div>
                          {/* Show parallel run recommendation if message contains it */}
                          {calc.message && (calc.message.includes("parallel run") || calc.message.includes("parallel")) && (() => {
                            // Try multiple patterns to match parallel run count
                            const match1 = calc.message.match(/(\d+)\s+parallel\s+run/i);
                            const match2 = calc.message.match(/Use\s+(\d+)\s+parallel/i);
                            const match = match1 || match2;
                            if (match) {
                              const parallelCount = parseInt(match[1], 10);
                              return (
                                <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 p-2 rounded-md mb-2">
                                  <strong>Parallel Runs Required:</strong> {parallelCount} × {calc.recommendedGauge}
                                </div>
                              );
                            }
                            // If message mentions parallel but we can't extract count, show generic message
                            if (calc.message.includes("parallel")) {
                              return (
                                <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 p-2 rounded-md mb-2">
                                  <strong>Parallel Runs Required:</strong> Multiple runs of {calc.recommendedGauge} needed
                                </div>
                              );
                            }
                            return null;
                          })()}
                          {selectedWire?.gauge && selectedWire.gauge !== calc.recommendedGauge && !calc.message?.includes("parallel run") && (
                            <>
                              <div className="flex justify-between items-center">
                                <span className="text-sm text-muted-foreground">Current Gauge</span>
                                <Badge variant={calc.status === "error" ? "destructive" : "secondary"}>
                                  {selectedWire.gauge}
                                </Badge>
                              </div>
                              <Button
                                variant="outline"
                                size="sm"
                                className="w-full mt-2"
                                onClick={() => {
                                  if (selectedWire && onUpdateWire && calc.recommendedGauge) {
                                    onUpdateWire(selectedWire.id, { gauge: calc.recommendedGauge });
                                    triggerSaveFeedback();
                                  }
                                }}
                              >
                                Update to {calc.recommendedGauge}
                              </Button>
                            </>
                          )}
                        </>
                      )}
                      {/* Show voltage drop for actual wire gauge if different from recommended */}
                      {selectedWire?.gauge && selectedWire.gauge !== calc.recommendedGauge && (() => {
                        // Calculate voltage drop for actual wire gauge
                        const WIRE_DATA: Record<string, { resistance: number }> = {
                          "18 AWG": { resistance: 6.385 },
                          "16 AWG": { resistance: 4.016 },
                          "14 AWG": { resistance: 2.525 },
                          "12 AWG": { resistance: 1.588 },
                          "10 AWG": { resistance: 0.9989 },
                          "8 AWG": { resistance: 0.6282 },
                          "6 AWG": { resistance: 0.3951 },
                          "4 AWG": { resistance: 0.2485 },
                          "2 AWG": { resistance: 0.1563 },
                          "1 AWG": { resistance: 0.1240 },
                          "1/0 AWG": { resistance: 0.0983 },
                          "2/0 AWG": { resistance: 0.0779 },
                          "3/0 AWG": { resistance: 0.0618 },
                          "4/0 AWG": { resistance: 0.0490 },
                        };
                        
                        const actualGauge = selectedWire.gauge.replace(/ AWG$/i, '').replace(/\\0/g, '/0');
                        const wireData = WIRE_DATA[selectedWire.gauge];
                        if (wireData && calc.current != null && calc.length != null && calc.voltage != null) {
                          const resistancePerFoot = wireData.resistance / 1000;
                          const voltageDrop = 2 * calc.current * resistancePerFoot * calc.length;
                          const voltageDropPercent = (voltageDrop / calc.voltage) * 100;
                          
                          return (
                            <div className="space-y-2">
                              <div className="flex justify-between items-center">
                                <span className="text-sm font-medium">Voltage Drop ({selectedWire.gauge})</span>
                                <span className={`font-mono font-medium ${
                                  voltageDropPercent > 3 
                                    ? "text-destructive" 
                                    : voltageDropPercent > 2.5 
                                      ? "text-amber-600 dark:text-amber-400" 
                                      : "text-chart-2"
                                }`}>
                                  {voltageDropPercent.toFixed(2)}%
                                </span>
                              </div>
                              <div className="flex justify-between items-center">
                                <span className="text-sm text-muted-foreground">Voltage Drop ({calc.recommendedGauge})</span>
                                <span className={`font-mono text-sm ${
                                  (calc.voltageDropPercent ?? calc.voltageDrop ?? 0) > 3 
                                    ? "text-destructive" 
                                    : (calc.voltageDropPercent ?? calc.voltageDrop ?? 0) > 2.5 
                                      ? "text-amber-600 dark:text-amber-400" 
                                      : "text-chart-2"
                                }`}>
                                  {((calc.voltageDropPercent ?? calc.voltageDrop) != null) 
                                    ? (calc.voltageDropPercent ?? calc.voltageDrop ?? 0).toFixed(2) 
                                    : '—'}%
                                </span>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })()}
                      {/* Show recommended gauge voltage drop if actual gauge matches recommended */}
                      {(!selectedWire?.gauge || selectedWire.gauge === calc.recommendedGauge) && (calc.voltageDrop != null || calc.voltageDropPercent != null) && (
                        <div className="flex justify-between items-center">
                          <span className="text-sm font-medium">Voltage Drop</span>
                          <span className={`font-mono font-medium ${
                            (calc.voltageDropPercent ?? calc.voltageDrop ?? 0) > 3 
                              ? "text-destructive" 
                              : (calc.voltageDropPercent ?? calc.voltageDrop ?? 0) > 2.5 
                                ? "text-amber-600 dark:text-amber-400" 
                                : "text-chart-2"
                          }`}>
                            {((calc.voltageDropPercent ?? calc.voltageDrop) != null) 
                              ? (calc.voltageDropPercent ?? calc.voltageDrop ?? 0).toFixed(2) 
                              : '—'}%
                          </span>
                        </div>
                      )}
                    </div>

                    {calc.status === "warning" && (
                      <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 p-3 rounded-md">
                        {(() => {
                          // Check actual voltage drop to determine warning message
                          const actualVoltageDrop = (() => {
                            if (selectedWire?.gauge && calc.current != null && calc.length != null && calc.voltage != null) {
                              const WIRE_DATA: Record<string, { resistance: number }> = {
                                "18 AWG": { resistance: 6.385 },
                                "16 AWG": { resistance: 4.016 },
                                "14 AWG": { resistance: 2.525 },
                                "12 AWG": { resistance: 1.588 },
                                "10 AWG": { resistance: 0.9989 },
                                "8 AWG": { resistance: 0.6282 },
                                "6 AWG": { resistance: 0.3951 },
                                "4 AWG": { resistance: 0.2485 },
                                "2 AWG": { resistance: 0.1563 },
                                "1 AWG": { resistance: 0.1240 },
                                "1/0 AWG": { resistance: 0.0983 },
                                "2/0 AWG": { resistance: 0.0779 },
                                "3/0 AWG": { resistance: 0.0618 },
                                "4/0 AWG": { resistance: 0.0490 },
                              };
                              const wireData = WIRE_DATA[selectedWire.gauge];
                              if (wireData) {
                                const resistancePerFoot = wireData.resistance / 1000;
                                const voltageDrop = 2 * calc.current * resistancePerFoot * calc.length;
                                return (voltageDrop / calc.voltage) * 100;
                              }
                            }
                            return calc.voltageDropPercent ?? calc.voltageDrop ?? 0;
                          })();
                          
                          if (actualVoltageDrop > 3) {
                            return `Warning: Voltage drop (${actualVoltageDrop.toFixed(2)}%) exceeds 3% recommendation`;
                          } else {
                            return `Warning: Voltage drop (${actualVoltageDrop.toFixed(2)}%) is approaching 3% limit. Consider larger gauge for better safety margin.`;
                          }
                        })()}
                      </div>
                    )}
                    {calc.status === "error" && (
                      <div className="space-y-2">
                      <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 p-3 rounded-md">
                        {calc.message || "Error: Wire gauge insufficient or voltage drop too high"}
                        </div>
                        {/* Check if message suggests parallel runs OR if current exceeds 4/0 AWG capacity */}
                        {((calc.message && (calc.message.includes("parallel run") || calc.message.includes("parallel"))) || 
                          (calc.current && calc.current > 230 && calc.recommendedGauge === "4/0 AWG")) && 
                         selectedWire && onCreateParallelWires && (() => {
                          // Calculate parallel runs needed
                          let parallelCount = 1;
                          
                          // Try to extract from message first
                          if (calc.message) {
                            const match1 = calc.message.match(/(\d+)\s+parallel\s+run/i);
                            const match2 = calc.message.match(/Use\s+(\d+)\s+parallel/i);
                            const match = match1 || match2;
                            if (match) {
                              parallelCount = parseInt(match[1], 10);
                            }
                          }
                          
                          // If we couldn't extract from message, calculate from current
                          if (parallelCount === 1 && calc.current) {
                            // 4/0 AWG max is 230A at 75°C, calculate how many needed
                            const maxAmpacity = 230;
                            parallelCount = Math.ceil((calc.current || 0) / maxAmpacity);
                          }
                          
                          // Only show button if we need more than 1 parallel run
                          if (parallelCount > 1) {
                            return (
                              <Button
                                variant="default"
                                size="sm"
                                className="w-full mt-2"
                                onClick={() => {
                                  onCreateParallelWires(selectedWire.id, parallelCount);
                                  triggerSaveFeedback();
                                }}
                              >
                                Create {parallelCount} Parallel Wire{parallelCount > 1 ? 's' : ''} of {calc.recommendedGauge || '4/0 AWG'}
                              </Button>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    )}
                  </div>
                );
              }

              // No selection
              return (
                <div className="text-center text-muted-foreground py-8">
                  <Calculator className="h-12 w-12 mx-auto mb-3 opacity-20" />
                  <p className="text-sm">Select a component or wire to view calculations</p>
                </div>
              );
            })()}
          </TabsContent>
        </ScrollArea>
      </Tabs>
    </div>
  );
}
