# CLAUDE.md - VictronDesigner.com AI Assistant Guide

## Project Overview

**VictronDesigner.com** is a professional electrical schematic design tool for Victron energy systems (solar/power systems). It provides a drag-and-drop interface with terminal-based wire connections, automatic wire sizing calculations based on ABYC/NEC standards, real-time orthogonal wire routing with grid snapping, and AI-powered system recommendations.

**User Preference**: Use simple, everyday language when communicating about this project.

## Quick Reference

- **Main Entry**: `server/index.ts` (Express backend)
- **Frontend Entry**: `client/src/main.tsx` (React + Vite)
- **Schema**: `shared/schema.ts` (TypeScript types & Drizzle ORM)
- **Canvas Dimensions**: 2560px × 1440px (a soft frame of reference for the AI prompt and its vision renders - the real canvas is unbounded)
- **Grid Size**: 20px snap grid
- **Design Guidelines**: `design_guidelines.md` (Material Design 3 adapted for technical tools)

## Codebase Structure

```
VictronDesigner/
├── client/src/           # React frontend
│   ├── components/       # UI components
│   │   ├── ui/          # Shadcn/ui components (Radix UI primitives)
│   │   ├── SchematicCanvas.tsx    # Main canvas component
│   │   ├── SchematicComponent.tsx # Individual component renderer
│   │   ├── ComponentLibrary.tsx   # Component palette
│   │   ├── PropertiesPanel.tsx    # Right sidebar
│   │   ├── AIPromptDialog.tsx     # AI generation UI
│   │   ├── ExportDialog.tsx       # Export functionality
│   │   └── TopBar.tsx             # Application header
│   ├── lib/             # Utility libraries
│   │   ├── terminal-config.ts     # Terminal definitions for all components
│   │   ├── wire-routing.ts        # Orthogonal routing algorithm
│   │   ├── theme-provider.tsx     # Dark/light mode
│   │   └── utils.ts               # General utilities
│   ├── pages/           # Page components
│   │   └── SchematicDesigner.tsx  # Main app page
│   └── hooks/           # React hooks
│
├── server/              # Express backend
│   ├── index.ts         # Server entry point
│   ├── routes.ts        # API endpoints
│   ├── wire-calculator.ts         # ABYC/NEC wire sizing
│   ├── export-utils.ts            # Shopping lists, labels, reports
│   ├── storage.ts                 # Database abstraction
│   └── vite.ts                    # Dev server integration
│
├── shared/              # Shared TypeScript types
│   └── schema.ts        # Data models, Drizzle schema, Zod validators
│
├── design_guidelines.md # Design system documentation
├── replit.md           # Project overview and recent changes
├── package.json        # Dependencies and scripts
├── tsconfig.json       # TypeScript configuration
├── vite.config.ts      # Vite bundler config
├── tailwind.config.ts  # Tailwind CSS config
└── drizzle.config.ts   # Database ORM config
```

## Technology Stack

### Frontend
- **Framework**: React 18.3 with TypeScript
- **Build Tool**: Vite 5.4
- **Routing**: Wouter 3.3 (lightweight React Router alternative)
- **State Management**: TanStack Query (React Query) for server state
- **UI Library**: Shadcn/ui (New York variant) built on Radix UI primitives
- **Styling**: Tailwind CSS 3.4 with custom design tokens
- **Theming**: next-themes for dark/light mode
- **Icons**: Lucide React

### Backend
- **Runtime**: Node.js with TypeScript
- **Framework**: Express.js 4.21
- **Database**: PostgreSQL (Neon serverless)
- **ORM**: Drizzle ORM 0.39 with Zod validation
- **Session Storage**: PostgreSQL-backed sessions (connect-pg-simple)
- **AI Integration**: OpenAI API (GPT-5.x family; the model is configurable in Admin Settings)

### Development Tools
- **TypeScript**: 5.6.3 with strict mode
- **ESBuild**: For production server bundling
- **tsx**: For development server with hot reload
- **Replit Plugins**: Cartographer, dev banner, runtime error modal

## Key Architectural Patterns

### Path Aliases
TypeScript path aliases are configured in `tsconfig.json`:
- `@/*` → `client/src/*` (frontend code)
- `@shared/*` → `shared/*` (shared types)
- `@assets/*` → `attached_assets/*` (images)

**Always use these aliases** instead of relative paths for imports.

### Monorepo Structure
This is a **monorepo** with client, server, and shared code in one repository. The build process:
1. Development: `npm run dev` runs tsx server with Vite dev middleware
2. Production: `npm run build` builds Vite frontend to `dist/public/` and esbuild bundles server to `dist/`
3. Start: `npm start` runs the production server

### Database Schema (Drizzle ORM)
Located in `shared/schema.ts`:

```typescript
// Database tables
users: { id, username, password }
schematics: { id, name, description, systemVoltage, components (JSONB), wires (JSONB), createdAt, updatedAt }

// Key types
SchematicComponent: { id, type, name, x, y, properties }
Wire: { id, fromComponentId, toComponentId, fromTerminal, toTerminal, polarity, length, gauge, current, voltageDrop, color }
```

**Important**: `components` and `wires` are stored as JSONB arrays in PostgreSQL.

## Terminal System - Critical Concept

### Terminal Configuration
Each component type has **defined terminal connection points** in `client/src/lib/terminal-config.ts`. This is a **critical file** for understanding how components connect.

**Terminal Types**:
- `positive` / `negative` - DC power terminals
- `ground` - Data/communication terminals
- `ac-in` / `ac-out` - AC power terminals
- `pv-positive` / `pv-negative` - Solar panel terminals

**Terminal Properties**:
```typescript
interface Terminal {
  id: string;              // Unique ID (e.g., "dc-positive", "pos-1")
  type: TerminalType;      // Terminal type
  label: string;           // Display label
  x: number;               // Relative X position from component top-left
  y: number;               // Relative Y position from component top-left
  color: string;           // CSS color variable
  orientation: "left" | "right" | "top" | "bottom";  // Wire exit direction
}
```

### Component Orientation (rotation & mirroring)
Components can be turned in 90-degree steps and mirrored. State lives in
`properties`: `rotation` (0/90/180/270), `mirrorX`, `mirrorY`.

**The transform is applied inside `getComponentTerminals` and
`getComponentDimensions`.** Everything resolves geometry through those two, so
wire routing, hit testing, the selection box, canvas bounds, server-side overlap
detection and PNG export all inherit rotation without knowing it exists. When
adding code that needs a component's size or terminals, call those helpers -
never a local size table.

- `getComponentDimensions()` - the **rotated** footprint (what you almost always want)
- `getBaseComponentDimensions()` - the unrotated artwork size (renderer only)

Rendering draws the artwork at its natural size and turns it with a CSS
transform. The terminal overlay sits deliberately *outside* that wrapper -
terminals come back already rotated, so wrapping them would apply the transform
twice. Text nodes are counter-transformed (`.component-artwork` in `index.css`)
so labels never read backwards or upside down.

Only quarter turns are allowed: the router is orthogonal and terminals declare
which edge they exit from, so arbitrary angles would make those meaningless.

### Custom Components (user-defined parts)
Signed-in users can define their own component with their own terminals
(`client/src/components/CustomComponentEditor.tsx`, stored in `custom_components`).

**Placed instances snapshot the definition** - terminals, dimensions, appearance
and supported voltages are copied into the instance's `properties` at drop time,
so a saved schematic keeps rendering correctly after the definition is edited or
deleted. `definitionId`/`definitionVersion` exist to detect drift, not to resolve
geometry.

Custom parts deliberately carry **no** `voltage` property: there is no voltage
field in the panel to correct it, so a frozen snapshot would go stale against the
live system voltage and feed both wire sizing and `inferSystemVoltage()`.
`supportedVoltages` (a list, e.g. `[12, 24]` for a dual-voltage charger) is the
declared constraint instead; empty means "not declared" and the voltage-mismatch
check skips the part.

### Component Dimensions (Critical for AI Generation)
When AI generates systems, components must not overlap. Minimum spacing:
- **Horizontal**: 300px between component centers
- **Vertical**: 250px between component centers

```typescript
// Component sizes (width × height)
multiplus: 180×140px
quattro: 240×150px
argofet: 150×110px
cyrix-ct: 130×90px
mppt: 160×130px
cerbo: 180×120px
bmv: 140×140px
smartshunt: 140×130px
battery: 160×110px
solar-panel: 140×120px
ac-load: 120×100px
dc-load: 120×100px
busbar-positive: 200×60px
busbar-negative: 200×60px
```

### Terminal IDs by Component
**Critical reference** for wiring:

```typescript
multiplus: "ac-in", "ac-out", "dc-positive", "dc-negative"
quattro: "ac-in-1-*", "ac-in-2-*", "ac-out-*" (hot/neutral/ground each), "dc-positive", "dc-negative"
argofet: "input-positive", "out-1-positive", "out-2-positive", "out-3-positive"
cyrix-ct: "batt-1-positive", "batt-2-positive", "ground"
mppt: "pv-positive", "pv-negative", "batt-positive", "batt-negative"
cerbo: "data-1", "data-2", "data-3", "power"
bmv: "data"
smartshunt: "negative" (battery side), "system-minus" (system side), "data"
battery: "positive", "negative"
solar-panel: "positive", "negative"
ac-load: "ac-in"
dc-load: "positive", "negative"
busbar-positive: "pos-1" through "pos-6"
busbar-negative: "neg-1" through "neg-6"
```

## Wire Routing Algorithm

### Key File: `client/src/lib/wire-routing.ts`

**Grid Snapping**: All coordinates snap to 20px grid for clean alignment.

**Orthogonal Routing**: Wires use only horizontal and vertical segments with rounded corners (no diagonal lines).

**Early Offset Strategy**:
- Wires separate immediately from source (2×GRID_SIZE = 40px exit distance)
- Each wire maintains dedicated lane throughout journey
- Distance-based routing: simple for close components (<120px), offset lanes for distant components
- Overshoot prevention: exit/entry distances clamped to 1/3 total distance

**Two Routing Functions**:
1. `calculateOrthogonalPathWithOrientation()` - Uses terminal orientations (preferred)
2. `calculateOrthogonalPath()` - Legacy function with wireOffset parameter

**Wire Length Calculation**:
- Euclidean distance in pixels / pixels-per-inch / 12 (convert to feet)
- Adds 20% for routing and connections

## Wire Sizing - ABYC/NEC Standards

### Key File: `server/wire-calculator.ts`

**Wire Gauge Data**: Resistance and ampacity tables for AWG sizes 18 through 4/0.

**Calculation Inputs**:
```typescript
{
  current: number;          // Load current in amps
  length: number;           // Wire run length in feet
  voltage: number;          // System voltage (12/24/48V)
  temperatureC: number;     // Ambient temperature (default 30°C)
  insulationType: "60C" | "75C" | "90C";  // Default 75°C
  bundlingFactor: number;   // Derating for bundled wires (default 1.0)
  maxVoltageDrop: number;   // Max voltage drop % (default 3% per ABYC)
}
```

**Algorithm**:
1. Calculate maximum allowable voltage drop: `maxVDropVolts = voltage × maxVoltageDrop / 100`
2. Apply temperature derating factor from NEC Table 310.15(B)(2)(a)
3. For each gauge (smallest to largest):
   - Calculate voltage drop: `VD = 2 × I × R × L / 1000` (2 for round trip)
   - Calculate derated ampacity: `baseAmpacity × tempDeratingFactor × bundlingFactor`
   - If both voltage drop and ampacity requirements met, use this gauge
4. Return smallest gauge that meets both requirements

**Wire Gauge Selection Guide** (used by AI; ABYC 105°C free-air ampacity with 20% margin):
```
0-50A: 10 AWG
50-65A: 8 AWG
65-100A: 6 AWG
100-130A: 4 AWG
130-175A: 2 AWG
175-200A: 1 AWG
200-235A: 1/0 AWG
370A+: parallel 4/0 AWG runs
```

## AI System Generation

### Endpoints
1. **POST /api/ai-generate-system** - Full system generation from prompt
2. **POST /api/ai-wire-components** - Wire existing components

### Critical Wiring Rules (Enforced by AI)
1. **SmartShunt Placement**: MUST be in negative path between battery and ALL loads
   - Battery negative → SmartShunt "negative" terminal
   - SmartShunt "system-minus" → All loads' negative terminals
   - Ensures ALL current flows through shunt for accurate monitoring

2. **Bus Bar Usage**:
   - Use when 3+ connections of same type
   - Separate DC and AC bus bars (never mix)
   - Never mix polarities on same bus bar
   - Clear naming: "DC Positive Bus", "DC Negative Bus", "AC Positive Bus", "AC Negative Bus"

3. **Wire Requirements**: ALL wires must have these fields:
   ```typescript
   {
     fromComponentId: string;    // Source component ID
     toComponentId: string;      // Destination component ID
     fromTerminal: string;       // Source terminal ID (exact match from terminal-config.ts)
     toTerminal: string;         // Destination terminal ID (exact match)
     polarity: "positive" | "negative" | "neutral" | "ground";
     gauge: string;              // e.g., "10 AWG"
     length: number;             // in feet
   }
   ```

### AI Prompt System (`server/ai/skills/`)
Prompts are **versioned skills**, not inline strings. They used to be pasted into
`server/routes.ts` twice, which is how the Lynx terminal ids ended up documented
in one copy and not the other.

- `server/ai/skills/fragments.ts` - the reusable pieces: component dimensions,
  layout rules, terminal ids, wiring rules, wire gauge selection, orientation
- `server/ai/skills/` - the skills that compose those fragments into a prompt

**When modifying AI behaviour**, edit the fragment - every skill that uses it
picks the change up. Preview the rendered prompt without spending a model call:
`GET /api/admin/ai/skills/:id/preview`.

### Which vendor serves the configured model
The production endpoints call the OpenAI SDK directly (they need streaming,
which `server/ai/providers` does not expose), so `server/ai/model-client.ts`
picks the base URL and key from the model id:

- `gemini-*` -> Google's OpenAI-compatible endpoint, `GEMINI_API_KEY`
- `vendor/model` -> OpenRouter, `OPENROUTER_API_KEY`
- anything else -> OpenAI, `OPENAI_API_KEY`

Before this, every id went to OpenAI, so the admin "AI model" setting could
name a model it could not actually reach - it 404'd at request time rather
than being rejected at configuration time. Prefer a bare `gemini-*` id over
`google/gemini-*`: same model, but billed to our own Google key instead of a
reseller balance that can run dry.

### AI access control
The AI endpoints spend real money on the platform key, so they are **not open**:
- All four (`ai-generate-system`, `-wire-components`, `-iterative`, `-stream`)
  sit behind `requireAiQuota` in `server/routes.ts` - sign-in required
- Two caps, both enforced: a per-user lifetime allowance (default $10) and a
  monthly cap (default $5). See `server/ai/usage-limits.ts`
- Admin view and top-ups: `/ai-usage-admin`
- Cost is derived in `observability-storage.ts` from token usage. A model with
  no price entry logs `null`, which means *unknown* - never treat it as zero

### AI benchmark playground (`npm run bench`)
The harness in `server/ai/benchmark/` tests, compares and grades prompt/model
changes. The CLI is the intended interface (admin API exists too, at
`/api/admin/ai/benchmarks`); on a production checkout the `.env` is root-owned,
so run it with sudo:

```bash
sudo npm run bench -- suites          # what exists + which provider keys are set
sudo npm run bench -- run --suite core-designs --model gpt-5.2 --judge --label "why"
sudo npm run bench -- list            # recent runs
sudo npm run bench -- compare <a> <b> # case-by-case diff of two runs (8-char ids ok)
sudo npm run bench -- judge <runId>   # grade a stored run's outputs, no regeneration
sudo npm run bench -- exemplar --case van-12v --models a,b,c --judge
sudo npm run bench -- report --out review.html  # visual review of every exemplar
```

How grading works, and the traps:
- The **validator score** (`design-validator.ts`) is the primary metric; each
  case also has machine-checked expectations. Both run on the *normalized*
  design, same as production.
- `--judge` adds a **vision-judge panel**: cheap models (default gpt-5-mini,
  claude-haiku-4-5, gemini-3.6-flash, filtered to keys in `.env`) grade the
  rendered PNG on layout/routing/correctness/completeness. The stored score is
  the panel **median**; stddev is kept because judges disagree - a
  `lowConfidence` flag marks single-judge or split verdicts. Never act on a
  low-confidence judge number without reading the notes.
- **Exemplars** (`bench exemplar`) are one-off reference designs per case,
  stored in `benchmark_exemplars` and shown to judges as a calibration anchor.
  Generate them once; they're reused free. `--models a,b,c` runs several and
  keeps the best (validator score first, judge panel breaks ties) - no single
  vendor wins every case, so a best-of sweep beats trusting one model.
- **`bench report`** writes a self-contained HTML file (renders, validator
  issues, per-judge notes) for human review of the reference set.
- Every run records a **prompt content hash** (`skillFingerprint`) plus git
  rev/dirty. Version strings are hand-bumped and lie; the hash is what proves
  two runs used the same prompt. `compare` says so explicitly.
- LLM output is not reproducible: use `--repeats` and read stddev instead of
  trusting one sample. Runs cost real money on the platform keys; costs are
  printed and persisted (null = unpriced model, never "free").
- A low validator score is evidence, not proof - read the issues before
  blaming the model. The branch-current bug below was found exactly this way:
  Fable's van-12v design scored 29 and was actually perfect.

### AI prompt caching
The Anthropic provider (`server/ai/providers/anthropic.ts`) marks the system
prompt as an `ephemeral` cache breakpoint on every call, covering every native
Claude model (Fable, Opus, Sonnet, Haiku) through the one adapter. Verified
against the real API: a call wrote ~4.7k tokens to cache, the next call read
them back (input tokens for that portion dropped from full price to ~10%).
Below a model's minimum cacheable prefix (Haiku's is higher than Opus/Sonnet's)
the breakpoint is a harmless no-op. OpenAI and Gemini cache automatically
server-side with no request field to set - already confirmed via
`usage.prompt_tokens_details.cached_tokens` / `usageMetadata.cachedContentTokenCount`.

Also: the Anthropic adapter uses `client.messages.stream()` +
`.finalMessage()`, not `.create()` - Fable's long reasoning turns trip the
SDK's "streaming required past 10 minutes" guard on the non-streaming call.

### AI vision on iteration
From the second iteration, both iterating endpoints attach a rendered PNG of the
current design (`server/ai/schematic-image.ts`, drawn with node-canvas). The
model cannot see overlaps or long wire runs from JSON alone. Rendering happens
per iteration so it sees what it just produced. Non-vision models are detected
and sent text only.

## Design System (Material Design 3 Adaptation)

### Key File: `design_guidelines.md`

**Core Principles**:
1. **Clarity First** - Technical accuracy over decoration
2. **Spatial Efficiency** - Dense information without clutter
3. **Purposeful Color** - Color indicates status, warnings, electrical properties
4. **Professional Precision** - Engineering-grade visual language

### Color Palette (CSS Variables)
Functional colors defined in Tailwind config:
- **Wire Colors**:
  - Positive: Red (`hsl(0 70% 50%)`)
  - Negative: Black/Dark (`hsl(210 15% 15%)`)
  - Ground: Green (`hsl(142 71% 45%)`)
  - AC Neutral: White (`hsl(210 5% 95%)`)

### Typography
- **Primary**: Inter (technical interfaces)
- **Monospace**: JetBrains Mono (specifications, calculations, wire labels)

### Spacing System (Tailwind)
Use multiples of 4px: `p-2` (8px), `m-4` (16px), `gap-8` (32px), etc.

### Layout System
- **Left Toolbar**: 280px (component library)
- **Right Panel**: 320px (properties/calculations)
- **Canvas**: Flexible center with 20×20px grid overlay

## Development Workflows

### Starting Development Server
```bash
npm run dev
# Runs tsx server/index.ts with Vite dev middleware
# Backend: http://localhost:5000
# Frontend: Proxied through Express
```

### Type Checking
```bash
npm run check
# Runs tsc without emitting files
```

### Building for Production
```bash
npm run build
# 1. Vite builds frontend → dist/public/
# 2. esbuild bundles server → dist/index.js
```

### Production Deployment (Systemd)
The production server runs as a systemd service:

```bash
# Check service status
sudo systemctl status victron-designer.service

# Restart after code changes (MUST rebuild first!)
npm run build
sudo systemctl restart victron-designer.service

# View logs
sudo journalctl -u victron-designer.service -f

# Service file location: /etc/systemd/system/victron-designer.service
```

**Important**: After changing any server-side TypeScript files (`server/*.ts`, `shared/*.ts`), you MUST:
1. Run `npm run build` to recompile
2. Run `sudo systemctl restart victron-designer.service` to restart

### Database Migrations
```bash
npm run db:push
# Pushes Drizzle schema changes to PostgreSQL
```

### Adding New Components

1. **Define Terminal Configuration** in `client/src/lib/terminal-config.ts`:
   ```typescript
   "new-component": {
     width: 160,
     height: 120,
     terminals: [
       { id: "terminal-1", type: "positive", label: "T1", x: 30, y: 100, color: "hsl(var(--wire-positive))", orientation: "bottom" },
     ],
   }
   ```

2. **Add Component Type** to TypeScript types if needed

3. **Update Component Library** in `client/src/components/ComponentLibrary.tsx`

4. **Create SVG Rendering** in `client/src/components/SchematicComponent.tsx`

5. **Update AI Prompts** in `server/ai/skills/fragments.ts` (shared by every skill)

### Adding New API Endpoints

1. **Define Route** in `server/routes.ts`:
   ```typescript
   app.post("/api/your-endpoint", async (req, res) => {
     try {
       // Implementation
       res.json(result);
     } catch (error: any) {
       res.status(500).json({ error: error.message });
     }
   });
   ```

2. **Add Types** to `shared/schema.ts` if needed

3. **Create Frontend Hook** using TanStack Query in component or `client/src/hooks/`

## Code Conventions

### TypeScript
- **Strict Mode**: Enabled (`strict: true` in tsconfig.json)
- **No Implicit Any**: Always type parameters and return values
- **Prefer Interfaces**: For object shapes, use `interface` over `type`
- **Use Zod**: For runtime validation of external data (API requests, AI responses)

### React Patterns
- **Functional Components**: Always use function components with hooks
- **Props Typing**: Define explicit prop interfaces
  ```typescript
  interface MyComponentProps {
    value: string;
    onChange: (value: string) => void;
  }

  export function MyComponent({ value, onChange }: MyComponentProps) {
    // Implementation
  }
  ```

### File Naming
- **Components**: PascalCase (e.g., `SchematicCanvas.tsx`)
- **Utilities**: kebab-case (e.g., `wire-routing.ts`)
- **Hooks**: kebab-case with `use-` prefix (e.g., `use-toast.ts`)

### Import Order
1. External dependencies (React, libraries)
2. Internal aliases (`@/`, `@shared/`)
3. Relative imports
4. Types (if using `import type`)

### State Management
- **Server State**: Use TanStack Query (`useQuery`, `useMutation`)
- **Local UI State**: Use React `useState`, `useReducer`
- **Derived State**: Use `useMemo` for expensive calculations
- **Side Effects**: Use `useEffect` with proper dependency arrays

### Error Handling
- **Backend**: Always wrap route handlers in try/catch
- **Frontend**: Use error boundaries for component errors
- **API Calls**: TanStack Query handles errors automatically (use `onError` callbacks)

## Common Tasks for AI Assistants

### Task: Fix Wire Routing Issue
1. Read `client/src/lib/wire-routing.ts` to understand current algorithm
2. Check `client/src/lib/terminal-config.ts` for terminal orientations
3. Review wire rendering in `client/src/components/SchematicCanvas.tsx`
4. Test with different component positions and terminal orientations

### Task: Add New Component Type
1. Update `TERMINAL_CONFIGS` in `client/src/lib/terminal-config.ts`
2. Add SVG rendering case in `client/src/components/SchematicComponent.tsx`
3. Add to component library in `client/src/components/ComponentLibrary.tsx`
4. Update AI system prompts in `server/routes.ts` (2 prompts: full system + wire-only)
5. Update component dimensions list in this CLAUDE.md

### Task: Modify Wire Calculation Logic
1. Read `server/wire-calculator.ts` to understand ABYC/NEC implementation
2. Check wire data tables (resistance, ampacity)
3. Test with various current/length/voltage combinations
4. Ensure voltage drop and ampacity requirements both met
5. Update wire gauge selection guide if thresholds change

### Task: Update AI System Generation
1. Edit the relevant fragment in `server/ai/skills/fragments.ts` (layout, wiring
   rules, terminal ids, gauge selection, orientation)
2. Preview the rendered prompt via `GET /api/admin/ai/skills/:id/preview` - no
   model call, no spend
3. Fragments are shared, so there is no second copy to keep in sync
4. If the change affects the shape of the model's output, extend
   `server/ai-design-normalizer.ts` so a bad value is repaired rather than
   reaching the canvas

### Task: Debug Component Overlap
1. Check component positions in database/state
2. Verify dimensions in `terminal-config.ts` match actual SVG sizes
3. Review AI spacing rules in `server/ai/skills/fragments.ts` (`layoutFragment`)
4. Ensure minimum spacing: 300px horizontal, 250px vertical
5. Use canvas grid overlay (20px grid) to visualize positions

### Task: Fix Dark/Light Mode Issues
1. Check theme provider in `client/src/lib/theme-provider.tsx`
2. Verify CSS variables in Tailwind config
3. Use `hsl(var(--variable-name))` for theme-aware colors
4. Reference `design_guidelines.md` for color palette
5. Test component rendering in both modes

## Testing Guidelines

Run the suite with `npm test` (Vitest). There are 300+ tests in `tests/`:
- `tests/unit/` - calculators, validator rules, wire routing, rotation geometry,
  AI pricing/quota logic, the AI design normalizer, schematic image rendering
- `tests/functional/` - component rendering and library behaviour (React Testing Library)
- `tests/integration/` - export and AI generation paths

Notes:
- `vitest.config.ts` sets `envDir: './tests'` on purpose. Vite's `loadEnv` reads
  the project `.env` at config time, and in a production checkout that file is
  root-owned `0600`, so without this `npm test` fails with EACCES for any
  non-root user.
- Not yet covered: E2E. Browser-driven flows (OAuth, drag-and-drop) are still
  manual, because the Google callback is pinned to the production domain.

## Environment Variables

Required for full functionality:
- `OPENAI_API_KEY` - OpenAI API key for AI generation
- `DATABASE_URL` - PostgreSQL connection string (Neon serverless)
- `NODE_ENV` - "development" or "production"

## Performance Considerations

1. **Canvas Rendering**: Large schematics (20+ components) may slow down
   - Consider virtualization for component library
   - Debounce wire routing calculations

2. **AI Generation**: OpenAI API calls can take 3-10 seconds
   - Show loading indicator (already implemented)
   - Consider caching common system patterns

3. **Database Queries**: Components/wires stored as JSONB
   - Full schematic loaded on each request
   - Consider pagination for schematic list

## Known Issues & Limitations

1. **Mobile Support**: Not optimized for mobile (desktop-first design)
2. **Real-time Collaboration**: Not supported (single-user editing)
3. **Undo/Redo**: Not implemented (use browser back button as workaround)
4. **Wire Label Positioning**: Labels use longest segment midpoint (may overlap)
5. **Community Component Sharing**: Not supported (custom components are private to their owner)

## Recent Changes

**Model mix: trial models on real requests** (Dec 20) - Admin Settings ->
"Model Mix" gives trial models a percentage of full designs or AI Wire; the
main model keeps at least 20%. `server/ai/model-mix.ts` picks at random per
request, and the table under it compares them (passed checks, backup needed,
score, time, cost) over 30 days.

- Only requests made while a mix is on are compared (`aiRouting.mixArm` in the
  log), each credited to the model it was *assigned*, even when the backup answered.
- A trial model needs a price and an API key. If it errors, even with a 400,
  stalls past its time or sends an unreadable design, the backup takes over.
- Requests with a picture always use the main model (not every trial can see).
- Changing a task's mix or main model restarts its comparison (`since` in the setting). A
  changed thinking level does not: remove and re-add the model to restart.
- Setting `ai_model_mix` in `app_settings`; empty lists turn it off.
- Adding a candidate: price in `pricing.ts`, benchmark it at two thinking
  levels, put the better one in `MODEL_REQUEST_PROFILES`.

Benchmarks behind the first mix (4 passes, 2 repeats, p50 time, cost per design):

| model (thinking) | full designs | time | cost | AI Wire |
|---|---|---|---|---|
| gemini-4-hydrogen (default) | 80-84 | ~60s | $0.13 | 91.0 |
| gemini-4-hydrogen (low, main since Dec 20) | 81.1 | 22s | $0.057 | 91.0 |
| gemini-4-helium (low) | 82.2 | 19s | $0.055 | 92.3 |
| gemini-4-helium (medium) | 83.4 | 32s | $0.089 | 92.3 |
| qwen/qwen4-35b-a3b (medium) | 83.9 | 29s | $0.003 | 92.3 |
| anthropic/claude-sonnet-5.5 (medium) | 81.2 | 54s | $0.095 | 86.6 |
| anthropic/claude-haiku-5.5 (default) | 69.3 | 109s | $0.015 | 91.4 |
| openai/gpt-6-luna (default) | 58.8 | 59s | $0.006 | 85.4 |
| deepseek-v4.1-flash-1214 (medium) | 79.9, 9/10 finished | 105s | $0.02 | 88.8 |
| x-ai/grok-4.7 (low) | 3/10 finished | 180s | - | 92.1 |

**"Manual review" notes replaced by calculations** (Dec 20, engine 1.9.0) - the
checker gave up on 177 of 254 real AI designs (Nov 29 - Dec 20), which also made
most AI Wire runs log as failed. Now 72, mostly unfinished circuits or values
only the user has. `shared/protection-analysis.ts`:

- **Lynx slots**: fuse >= slot current and <= what the cable allows (next
  standard size, max 150% of ampacity). Per-slot `properties.fuseRatings`
  (`{"fuse-1": 60}`), else read from the name, else shared `fuseRating`. A wrong
  *shared* rating is a warning naming the right fuse; a wrong per-slot one is an
  error. The shopping list uses the calculated sizes.
- **Charger branches** (`protection.charger-branch`, error): every path from a
  charger's output cable to a battery needs a fuse that protects that cable. AI
  Wire cannot add one, so it stops with `fixed-equipment-needs-review`.
- **Now calculated**: BMV (no draw), bolted Lynx links (current vs module
  rating), MPPT with only `amps`, inverter-fed chargers (volts x amps bound),
  mismatched PV panels/strings, custom parts with one +/- pair and declared
  watts/amps (checked as load *and* charger).
- AC loads on shore power no longer report "no inverter found".

Errors on that corpus went 126 -> 284: mostly charger cables behind a 200-400A main
fuse. New error types were sampled by hand. Benchmarked: Hydrogen core-designs
81.1 (was 80.4/84.0), pass rate 70% (was 20-30%); Ember ai-regressions 91.6.
Not done: AI lookup of what an undescribed custom part is (~8 of 254 designs).

**AI repairs send edits, not whole designs** (Oct 26) - after the first pass,
the AI replies with an edit list (add/remove/move/update a part or wire,
`server/ai/design-edits.ts`) applied to the best design so far; untouched parts
stay exactly as they were. It may instead reply `start_over` with a complete
design. Skipped edits (unknown ids) and discarded passes are reported back to
the next pass. Changing a design on the canvas uses the same edits from pass 1.
`AI_REPAIR_MODE = "rewrite"` restores the old behaviour; `bench run
--repair-mode edits|rewrite` A/Bs it. Benchmarked (core-designs, Argon, 2x, up
to 4 passes): mean 94.3 vs 92.9, cost $0.68 vs $1.00, p95 81s vs 142s; repair
passes raised the score 6 times / lowered it once, vs 5 / 2 for rewrites, which
dropped alternator-charging 71 -> 38 and 62 -> 4.

- **Bug fixed**: since the Aug 20 skills move, "change my design" requests never
  sent the canvas to the AI (27 logged; a 23-part canvas came back as a new
  11-part design). The first pass now includes it.
- **"Wire anyway"** on the Before AI Wire box skips the preflight
  (`skipPreflight`); the skipped items are logged in `attemptContext`.

**Design from a picture** (Oct 26) - the AI dialog takes an uploaded or
pasted picture (wiring diagram, sketch, photo) for a new design. The browser
shrinks it to 1600px JPEG; `server/ai/reference-image.ts` validates it and
sends it with fixed instructions on *every* round of the streaming endpoint
(repair rounds rebuild the whole design and would drift otherwise). Logs keep
only its size and sha256 in `inputSnapshot.referenceImage`, never the image.
A model without vision is refused with a 400. Tried on a real forum diagram
(23 parts, Lynx/Orion/2 MPPTs/MultiPlus): Argon copied the parts, ratings and
gauges in one 85s pass, score 87.

**Production model is now gemini-4-hydrogen** (Dec 17) - Google retired
gemini-4-argon on Dec 15 and silently redirected it to gemini-4-carbon, so
production ran Carbon for two days while logs still said "argon" (AI Wire
passed 1/14 vs 97/179 before, ~2x slower). Benchmarked on the current prompt
(1 repeat each, 180s limit; costs from list prices):

| model | core-designs | finished | ai-regressions | AI Wire time |
|---|---|---|---|---|
| gemini-4-hydrogen | 81.4 | 5/5 | 85.0 | ~11s |
| gpt-6.3-astra | 73.6 | 5/5 | 69.7 | ~9s |
| gemini-4-carbon | 70.2 | 5/5 | 85.0 | ~25s |
| gemini-4-neon | 96 (2 finished) | 2/5 | 86.6 | ~42s |
| gemini-3.8-flash | 78.0 | 4/5 | 82.4 | ~12s |

Neon times out under the production limit; Astra costs ~2x Hydrogen and is
weak on parallel banks / Lynx wiring. Single samples - rerun before trusting
small gaps. The pass-rate drop also predates the redirect (Dec 14: 0/13).

**meta/muse-ember-1.1 and per-model request profiles** (Dec 18) - in an
OpenRouter sweep Muse Ember's "broken JSON" was not bad JSON: it spent 26k-32k
of the 32k output budget *reasoning* and was cut off (`finish_reason:
length`). `modelRequestProfile()` in `server/ai/model-client.ts` now sets
`reasoning_effort: "medium"` for it on the primary call; unlisted models are
unchanged. 4 passes, 2 repeats vs Hydrogen: AI Wire 91.2 vs 91.0 at ~6s vs
~18s and ~1/35th the cost; full designs 68 vs ~82 (weak on alternator charging
and branch fusing). Good AI Wire model, not a full-design one - so AI Wire
now has its own setting: `ai_wire_model` (Admin Settings -> "AI Wire Model",
`appSettingsStorage.getAIWireModel()`), used only by `/api/ai-wire-components`.
Empty follows `ai_model`. Set to meta/muse-ember-1.1 on Dec 18; full designs
stay on Hydrogen.

The benchmark runner also now uses production's `parseAIDesign` (an empty
design used to score ~90 because no parts means no issues - stepfun/step-5
"won" that way), keeps the best design when a later pass is unparseable and
retries an unparseable first pass (as production does), and reports a reply
cut off at the token limit as "ran out of output tokens".

**Production model was gemini-4-argon** (Oct 24) - on core-designs at the
production 180s limit it finished 9/10 full designs (flash 7/10), median
~101s vs ~158s, ~$0.05 vs ~$0.07 each. Flash's finished designs scored higher
on the validator (98 vs 81, partly checker false alarms on Argon's Cyrix and
Orion wiring); judge 62 vs 58. gemini-3.8-flash stays the backup model.

**Fixes from a pass over a week of AI logs** (Oct 21) - every AI design from
the last 7 days was re-reviewed with the current checker (wire-components logs
keep the canvas in `response.attemptContext.inputSnapshot.existingDesign`).
Voltage-drop errors in them are already fixed by the normalizer now that the
engine resolves those wires. What was changed:

- **Bypassed parts** (new rule, `validateBypassedDevices`): a fuse, breaker,
  switch, BatteryProtect, SmartShunt, Lynx Shunt/BMS or Lynx fuse whose two
  sides are joined by wires/bus bars outside it. AI output had a shunt's system
  side wired back to the battery bus (monitor reads ~0), a fuse with in and out
  on one bus bar, and a switch with a wire around it. None was reported before.
- **Voltage mismatch false errors**: Cerbo, SmartShunt, BMV, Lynx, bus bars,
  fuses, breakers, switches and DC panels keep the 12V stamped when placed;
  they now accept 12/24/48. MPPTs accept 12/24 (75/100V models) or 12/24/48
  (150V+), Orions their in/out voltages. Only a *declared* voltage is
  widened - a part with none is still not checked, so no new errors.
- **MPPT "missing solar panel"** no longer fires when panels reach it through
  PV combiner bus bars, fuses, breakers or switches.
- **Orion input current** also uses declared `inputVoltage`/`outputVoltage`
  when the name has no "12/24" (engine 1.6.1).
- **AI Wire preflight** no longer refuses an inverter with no AC loads when
  its VA rating is known (the engine sizes it from the rating).

On the 101-design corpus: errors 100 -> 94, none added.

**Inverter rating overloads are warnings, not errors** (engine 1.6.0) - every
inverter cable is checked twice: against the loads drawn on its AC output
(an overload is an **error** - the design as drawn is wrong) and against the
inverter's rated continuous output (an overload is a **warning**,
`ratedOutputWarnings` / rule `analysis.rated-output` - fine today, too small
if the inverter is ever run flat out). An inverter with nothing drawn shows
its rated current, with any overload as a warning. `analyzeElectricalDesign`
runs the core three times (drawn / default / rated) only when a design has a
rated inverter. Messages are matched with their numbers ignored, so an as-drawn
error is never downgraded because its amps differ. On 101 designs the one
1.5.0 error from this (two Quattro 8000s, one with nothing drawn) is now 2 warnings.

**Current sharing solved from cable resistance, not assumed** (engine 1.5.0) -
`shared/dc-network.ts` is a nodal-analysis resistor-network solver. Wires the
tree walk cannot settle - parallel batteries, parallel cables, loops, series
links between batteries - are solved from each cable's resistance (gauge x
length, `conductorResistanceOhms`). Replaces the "bank / (n - 1)" equal-share
rule. On 101 designs: review errors 126 -> 100, "unresolved" 218 -> 35, every
added/removed error checked by hand.

- The only missing input is battery internal resistance. It is **not guessed**:
  identical batteries get the same value and a 0.01-100 milliohm (per 100Ah)
  sweep keeps the worst case; each battery/series string is also solved
  disconnected (BMS/fuse); batteries not declared identical (incl. no
  capacity) are also solved alone, which bounds them at full bank current.
- A cable in a parallel run with no gauge/length -> unresolved "set gauge and
  length", because its share depends on it.
- Circuit voltage comes from the batteries (a 12V starter circuit in a 24V boat
  is worked out at 12V); batteries of different voltage in parallel are refused.
- Inverters with nothing drawn on AC out are sized for their rated continuous
  output (Victron datasheet table by VA, `ratedContinuousWatts`). Inverters
  WITH drawn loads use the drawn loads; their rating is a warning (1.6.0).
- Split phase (120/240V): the drawing has one hot conductor, so legs are
  unknown; conductors are sized for every 120V load on one leg (240V loads at
  W/240 + 120V loads at W/120), a hard upper bound.
- A charger with no declared AC input is bounded by the breaker in series with
  it, else the shore inlet rating (as MultiPlus AC-in already was).
- Problems on the supply side (an unrated inverter elsewhere) no longer block a
  branch whose own current is known.
- Gauges like "3x2.5mm² (14 AWG)" use the bracketed AWG.

**Shared electrical analysis covers common Victron parts** (engine 1.4.0) -
`shared/electrical-analysis.ts` (what the design review shows, and what the AI
backup gate's "unresolved" check reads) resolved only 42% of wires across 101
real designs: one unmodeled part anywhere on a side blocked every wire on it.
Now 93%; review errors 142 -> 126 and "unresolved" warnings 2613 -> 218 on the
same corpus, every new error checked by hand (real voltage drop on long runs).

- Modeled: Cerbo GX (~3W datasheet typical, or declared watts), alternator (a
  charger at its declared amps), Lynx Shunt / Smart BMS / BatteryProtect
  (pass-through), transfer switch (AC pass-through, one source at a time),
  battery balancer (negligible draw).
- Orion input current is derived from the model name's voltage ratio when
  `inputAmps` is not declared ("48/12": a quarter of output, 90% efficient).
- Starting a walk AT a MultiPlus/Quattro or Orion stays on the side the wire
  is on (AC-in vs AC-out, Quattro in-1 vs in-2, DC input vs output) - it used
  to leak through and count the shore supply or the alternator twice.
- A MultiPlus seen from its AC input is a consumer sized to the shore inlet
  rating; a transfer-switch input leg is sized to its own source's rating.
- Battery-less islands (an Orion's 12V panel in a 48V boat, an alternator
  feeding an Orion) carry the far side's draw at the island's voltage.
- A wire whose far side has no supply carries that side's demand however many
  supplies sit behind it; only wires *between* supplies stay unresolved.
- Batteries joined on both + and - through pass-through parts are an inferred
  parallel bank; batteries wired - to + summing to system voltage are one
  series string. *(1.5.0: per-battery sharing is now solved from cable
  resistance - see the entry above.)*
- Stored metric gauges ("6 mm2") are rated as the largest AWG not exceeding
  them (`metricToAwgGauge`) in both checkers; they were "unrecognized".

**Charger branches and worst-case current in the validator** (Oct 2026) - real
designs reported a 60A solar fuse "carrying" the inverter's 257A and its 10 AWG
link to the bus bar needing 152A, which also blocked AI backup designs. Fixed in
`design-validator.ts`:

- `calculateWireCurrentByCut` gave up on branches with no loads, so a charger
  branch (MPPT/Orion -> fuse -> bus) fell to the whole-system trunk estimate.
  It now returns the chargers' own output, counting only chargers reached
  without walking *through* one (an Orion's branch is 30A, not 30A + the
  alternator feeding it). Load/source sums use the same restricted walk.
- A wire into a DC-DC charger's **input** carries its input draw:
  `amps x outV/inV / 0.9`, ratio parsed from the model name ("48/12").
- `calculateFuseCurrent` assumed the "out" terminal faces the loads; it now
  uses the cuts of the fuse's own wires and keeps the old logic as fallback.
- **Worst case, not net**: a clean cut is sized for `max(loads, chargers)`, not
  `loads - chargers` (that sized a 24V main cable for 78A against 138A of load).
  The ambiguous multi-battery fallback deliberately keeps the old net formula
  until bank splitting is solved - see the open issue below.
- A cut now reports whether it is genuinely trunk (batteries on both sides).
  Only then does the whole-system fallback apply; a branch headed by a fuse is
  sized to that fuse, and a branch of near-zero-draw devices (Cerbo,
  BatteryProtect ground) is skipped instead of guessed at 30-400A.

Measured on 101 real and reference designs, old vs new validator: errors
235 -> 166, mean score 71.9 -> 76.8. Every *new* error was checked by hand and
is real (e.g. 80A fuse on a 100A MPPT, 250A main fuse under 272A of load).
Exemplars stay at 100.

**Audited every component type against what the validator actually reads** -
triggered by a real design where an Orion-Tr DC-DC charger with no `amps` set
left its own wire un-sized ("Cannot determine current... gauge validation
skipped"). Grepped every `.properties?.` read in `design-validator.ts` against
every type in `TERMINAL_CONFIGS`, cross-checked against
`requiredPropertiesFragment()`. Found and fixed:

- `orion-dc-dc`, `blue-smart-charger`, `alternator`, `cyrix-ct`, `argofet` were
  never in the required-properties prompt - only `mppt`, `dc-breaker`/
  `ac-breaker` and `shore-power` were told they need a current rating. Added.
- `cyrix-ct`/`argofet` (battery combiners) had **no current-tracing branch at
  all** - any wire touching one always hit "cannot determine current"
  regardless of its own rating. Added to the same source-type list
  mppt/blue-smart-charger/orion-dc-dc/alternator already use.
- That fix first tried adding them to `TRUNK_INFRA` (the whole-system-current
  fallback) - wrong, because a combiner splits into separately-rated battery
  banks rather than carrying one common series current, so it computed
  whole-system load minus source (0, in a design with no loads yet) instead of
  reading the combiner's own rating. Reverted; fixed at the actual dedicated
  "read my own output current" branch instead.
- Found a second, pre-existing bug the same digging turned up: that dedicated
  branch only checked `fromComponent`, not `toComponent` - a wire authored
  battery → MPPT (rather than MPPT → battery) fell through to a rule that
  zeroes current for "a source doesn't draw current from a battery" (true for
  that rule's purpose, but nothing after it corrected the omission). Reproduced
  with unmodified `mppt` as a control before fixing, confirming it predated
  this session. Added the symmetric branch.
- `mppt.maxPVVoltage` was never required either, so the PV-overvoltage safety
  check silently never ran on AI-generated designs - not a warning, just a
  check that never fired. Since the prompt already requires `"model":
  "150|45"` (PV voltage | max current), `maxPVVoltage` is mechanically
  derivable from the first number - backfilled in the normalizer instead of
  asking the model for a second field that could drift out of sync with the
  first.

Added a benchmark case (`alternator-charging`, mirrors the real design that
found this) and an expectation checking every charge source declares a
rating. Measured before/after: the specific check went from failing on 2 of 3
generations to passing on 3 of 3 - a clean, low-noise signal, not a fuzzy
score. Skills bumped to 2026-09-05.1.

**Not yet fixed, found while verifying the above**: a design with two separate
battery banks joined by a combiner produces "cannot determine current" on
several *ordinary* fuse/switch/bus-bar wires too - unrelated to the five types
above. Looks like the same-polarity graph-cut current calculation
(`calculateWireCurrentByCut`) treats "battery reachable on both sides" as
ambiguous more often than it should once a design has two banks, and its
fallback doesn't reliably resolve two-bank topologies either. Flagged for a
follow-up session rather than expanded into here. *(Oct 2026: charger branches, Orions and empty branches are now resolved -
see the entry above - but genuinely ambiguous cuts in parallel/series banks
still use the old net whole-system estimate, which can under- or over-state
each battery's own cable.)*

**Production model is now gemini-3.8-flash** - benchmarked on the same suite
and prompt hash, 12 designs each:

| model | validator | pass | judge | repairs | cost/12 |
|---|---|---|---|---|---|
| gpt-5.4 (the old default) | 65.6 (stddev 31) | 58% | 52.8 | 28 | $1.35 |
| gemini-3.1-pro-preview | 90.6 | 100% | 57.6 | 2 | $1.98 |
| gemini-3.8-flash | 92.0 (stddev 7.4) | 100% | 61.5 | 0 | $0.70 |

gpt-5.4 was not merely lower but erratic, and produced one design scoring
zero. 3.8-flash then beat 3.1-pro on three of the four cases at a third of
the price, so it took over. `DEFAULT_AI_MODEL` is kept in step with the
setting so a fresh database does not fall back to the rejected model.

**Prompt A/B: name every part with its rating** - the vision judges kept
noting that parts were unlabelled, and measurement agreed: only ~30% of fuses,
bus bars and batteries had a rating in their name (the name is what the drawing
shows). One line in `layoutFragment()` took that to 85%, with no validator
regression. Skills bumped to 2026-09-03.3.

Two lessons from running it, both worth repeating:
- **Replicate the baseline before believing a delta.** The first baseline
  (n=8) read 95.4 validator / 53.6 judge; re-running the *identical* prompt
  hash at n=12 gave 92.5 / 57.2. The "regression" and the "judge improvement"
  the first comparison showed were both that one lucky draw, not the change.
- **Placement guidance in prose did nothing.** Instructions to put the main
  fuse beside the battery and keep wire runs short moved their own metrics not
  at all (battery-to-fuse 318px -> 321px, spans unchanged), so they were
  removed rather than left in as decoration. Layout quality appears to need the
  vision feedback loop, not more text.

**Reference designs regenerated best-of-5, and a renderer fix** - exemplars are
now chosen across claude-fable-5, gpt-5.5, gemini-3.1-pro, grok-4.6 and kimi-k3;
all six cases validate at 100. The PNG renderer shrinks a long component name
to fit instead of clipping it - vision judges were reading "300A Posit..." as a
design fault, and that complaint appeared in 5 of 19 judge notes before the fix
and 0 after.

**Branch-circuit wire current, fixed** - `design-validator.ts` sized every
wire between two "trunk-ish" component *types* (battery, fuse, switch, shunt,
bus bar) at the whole system's current. A fused branch off a bus bar - the
pattern `fuseGuidanceFragment()` tells the AI to use - therefore had its 5A
fridge wire failed for not carrying 157A. Real users saw bogus ABYC errors on
correct designs, and it deflated every benchmark score.

`calculateWireCurrentByCut()` replaces the type guess: cut the wire out of the
same-polarity graph (each polarity alone is a tree, though the DC circuit as a
whole is a loop), see which side still reaches a battery, and the other side is
what the wire feeds. Ambiguous cuts - series links and parallel banks put a
battery on both sides - fall back to the old whole-system estimate. Fable's
van-12v exemplar went 29 -> 100 on the same unchanged design.

**Prompt caching** - Anthropic requests now cache the system prompt (verified
live: cache write then cache read on repeat calls); OpenAI/Gemini confirmed
already automatic. Added the missing AWG-by-current table to the system prompt
(`wireGaugeFragment`, skills bumped to 2026-08-31.1) after benchmark exemplars
showed 12 AWG on 150A+ circuits.

**Benchmark playground with vision judging** - `npm run bench` CLI over the
existing harness; multi-judge PNG grading with median + disagreement, Fable
exemplars as calibration anchors, prompt content hashes for honest A/B runs.
Providers now accept image content parts (OpenAI, Anthropic, Gemini).

**AI access control and spend caps**
- All four AI endpoints now require sign-in (they previously served anonymous
  traffic on the platform key - 3,633 such requests were logged)
- Lifetime ($10) and monthly ($5) caps, both enforced; `/ai-usage-admin` for
  per-user view, top-ups and resets
- Token usage and cost are now actually persisted. They never were, so every
  `ai_logs` row had `cost_usd = null` and any cap would have been inert
- `lookupPrice` resolves rolling aliases (`gpt-5.2-chat-latest` -> `gpt-5.2`)

**Component orientation** - 90-degree rotation and mirroring, applied inside the
terminal/dimension resolvers. `R` / `Shift+R` rotates a whole selection.

**AI vision on iteration** - the design is rendered to PNG server-side each round
and shown to the model, so it can see overlaps and long runs.

**Custom components** - user-defined parts with author-placed terminals,
snapshotted on placement. Community sharing is deliberately not built.

**Units and library** - ft/m toggle alongside the existing AWG/mm² one; the
component library leads with common parts and hides the rest behind "Show more";
device-shaped icons replaced the repeated Cable/Gauge glyphs.

See `git log` for detail - each of these has a commit message explaining the
reasoning, and `replit.md` covers earlier work.

## Dependencies to Be Aware Of

### Critical Production Dependencies
- `openai` ^6.2.0 - AI system generation
- `drizzle-orm` ^0.39.1 - Database ORM
- `@neondatabase/serverless` ^0.10.4 - PostgreSQL driver
- `@tanstack/react-query` ^5.60.5 - Server state management
- `wouter` ^3.3.5 - Client-side routing

### UI Component Libraries
The app uses **Radix UI primitives** (25+ packages) with custom Shadcn/ui styling. These are **unstyled, accessible components** that we style with Tailwind CSS. Don't remove or replace these without understanding the design system.

## Tips for AI Assistants

1. **Always check terminal IDs** in `terminal-config.ts` before modifying wire connections
2. **Test wire routing** with both close and distant components
3. **Validate AI responses** - AI-generated systems must have valid terminal IDs and non-overlapping positions
4. **Use the grid** - All positions should snap to 20px grid
5. **Follow ABYC/NEC standards** - Wire calculations are legally significant
6. **Preserve component dimensions** - These are carefully calibrated to match visual SVG sizes
7. **Update both AI prompts** when changing wiring rules (full system + wire-only)
8. **Check design_guidelines.md** before making UI/UX changes
9. **Use path aliases** (`@/`, `@shared/`) instead of relative imports
10. **Simple language** - User prefers everyday language over technical jargon

## Getting Help

- **Design Guidelines**: See `design_guidelines.md`
- **Project Overview**: See `replit.md`
- **TypeScript Errors**: Run `npm run check`
- **Database Schema**: See `shared/schema.ts`
- **Component Terminal Reference**: See `client/src/lib/terminal-config.ts`

---

**Last Updated**: December 2025
**Maintainer**: AI Assistant
**Project Type**: Electrical schematic design tool (Victron energy systems)
