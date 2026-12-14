const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  computeTotalRamMB,
  computeTotalCpuPercent,
  parseTypeperfHeader,
  parseTypeperfRow,
  parseRamTypeperfHeader,
  parseRamTypeperfRow,
  parseLinuxSmapsRollupPssKB,
  parseLinuxDrmFdinfo,
  computeLinuxDrmGpuPercent,
  parseNvidiaSmiPmonLine,
  formatNetSpeed,
} = require("../electron/services/telemetryService.cjs");

describe("telemetryService helpers", () => {
  describe("computeTotalRamMB", () => {
    it("sums min(privateBytes, workingSetSize) across all processes on win32", () => {
      const metrics = [
        { type: "Browser", memory: { workingSetSize: 180 * 1024, privateBytes: 170 * 1024 } },
        { type: "Tab", memory: { workingSetSize: 220 * 1024, privateBytes: 205 * 1024 } },
        { type: "GPU", memory: { workingSetSize: 90 * 1024, privateBytes: 70 * 1024 } },
      ];
      assert.equal(computeTotalRamMB(metrics, "win32"), 445);
    });

    it("falls back to workingSetSize when privateBytes is missing or zero on win32", () => {
      const metrics = [
        { type: "Browser", memory: { workingSetSize: 100 * 1024 } },
        { type: "Tab", memory: { workingSetSize: 150 * 1024, privateBytes: 0 } },
      ];
      assert.equal(computeTotalRamMB(metrics, "win32"), 250);
    });

    it("uses workingSetSize on non-win32 platforms", () => {
      const metrics = [
        { type: "Browser", memory: { workingSetSize: 200 * 1024, privateBytes: 150 * 1024 } },
        { type: "Tab", memory: { workingSetSize: 100 * 1024, privateBytes: 80 * 1024 } },
      ];
      assert.equal(computeTotalRamMB(metrics, "linux"), 300);
      assert.equal(computeTotalRamMB(metrics, "darwin"), 300);
    });

    it("returns 0 for empty or invalid input", () => {
      assert.equal(computeTotalRamMB([], "win32"), 0);
      assert.equal(computeTotalRamMB(null, "win32"), 0);
    });
  });

  describe("computeTotalCpuPercent", () => {
    it("sums CPU across all processes and normalizes by cpuCores", () => {
      const metrics = [
        { type: "Browser", cpu: { percentCPUUsage: 12 } },
        { type: "Tab", cpu: { percentCPUUsage: 36 } },
        { type: "GPU", cpu: { percentCPUUsage: 16 } },
      ];
      assert.equal(computeTotalCpuPercent(metrics, 8), 8);
    });

    it("clamps result between 0 and 100", () => {
      const high = [{ cpu: { percentCPUUsage: 500 } }];
      assert.equal(computeTotalCpuPercent(high, 2), 100);
      const low = [{ cpu: { percentCPUUsage: -10 } }];
      assert.equal(computeTotalCpuPercent(low, 4), 0);
    });
  });

  describe("parseTypeperfHeader & parseTypeperfRow", () => {
    const header =
      '"(PDH-CSV 4.0)","\\\\HOST\\GPU Engine(pid_100_luid_0x0_phys_0_eng_0_engtype_3D)\\Utilization Percentage","\\\\HOST\\GPU Engine(pid_100_luid_0x0_phys_0_eng_1_engtype_Copy)\\Utilization Percentage","\\\\HOST\\GPU Engine(pid_100_luid_0x0_phys_0_eng_2_engtype_Copy)\\Utilization Percentage","\\\\HOST\\GPU Engine(pid_100_luid_0x0_phys_0_eng_3_engtype_VideoDecode)\\Utilization Percentage"';

    it("extracts engine types per column", () => {
      const cols = parseTypeperfHeader(header);
      assert.deepEqual(cols, ["__timestamp__", "3D", "Copy", "Copy", "VideoDecode"]);
    });

    it("sums utilization by engine type and returns the max engine total", () => {
      const cols = parseTypeperfHeader(header);
      // Copy engines sum to 12.5 + 7.5 = 20.0; 3D = 14.2; VideoDecode = 3.1 -> max is 20.0
      const row = '"12/13/2026 19:17:57.757","14.200000","12.500000","7.500000","3.100000"';
      assert.equal(parseTypeperfRow(row, cols), 20);
    });

    it("clamps GPU percentage to 0..100", () => {
      const cols = parseTypeperfHeader(header);
      const row = '"12/13/2026 19:17:57.757","115.0","0.0","0.0","0.0"';
      assert.equal(parseTypeperfRow(row, cols), 100);
    });
  });

  describe("formatNetSpeed", () => {
    it("formats KB/s and MB/s cleanly", () => {
      assert.equal(formatNetSpeed(0), "0.0 KB/s");
      assert.equal(formatNetSpeed(512 * 1024), "512.0 KB/s");
      assert.equal(formatNetSpeed(2.5 * 1024 * 1024), "2.5 MB/s");
    });
  });

  describe("parseRamTypeperfHeader & parseRamTypeperfRow", () => {
    const spanishHeader =
      '"(PDH-CSV 4.0)","\\\\HOST\\Proceso(electron#2)\\Id. de proceso","\\\\HOST\\Proceso(electron#1)\\Id. de proceso","\\\\HOST\\Proceso(electron)\\Id. de proceso","\\\\HOST\\Proceso(electron#2)\\Espacio de trabajo - Privado","\\\\HOST\\Proceso(electron#1)\\Espacio de trabajo - Privado","\\\\HOST\\Proceso(electron)\\Espacio de trabajo - Privado"';

    it("identifies pid and wsPrivate columns regardless of localized names", () => {
      const cols = parseRamTypeperfHeader(spanishHeader);
      assert.equal(cols.length, 7);
      assert.equal(cols[0].kind, "timestamp");
      assert.deepEqual(cols[1], { index: 1, instance: "electron#2", kind: "pid" });
      assert.deepEqual(cols[3], { index: 3, instance: "electron", kind: "pid" });
      assert.deepEqual(cols[4], { index: 4, instance: "electron#2", kind: "wsPrivate" });
      assert.deepEqual(cols[6], { index: 6, instance: "electron", kind: "wsPrivate" });
    });

    it("sums Private Working Set only for PIDs belonging to this app", () => {
      const cols = parseRamTypeperfHeader(spanishHeader);
      // electron#2 (PID 1001, ours) = 150 MB
      // electron#1 (PID 9999, other electron app) = 300 MB (must be excluded)
      // electron   (PID 1002, ours) = 188 MB
      const row = `"12/13/2026 19:28:10.103","1001.000000","9999.000000","1002.000000","${150 * 1024 * 1024}.000000","${300 * 1024 * 1024}.000000","${188 * 1024 * 1024}.000000"`;
      const allowedPids = new Set([1001, 1002]);
      assert.equal(parseRamTypeperfRow(row, cols, allowedPids), 338);
    });

    it("returns null when no matching PIDs are present in the row", () => {
      const cols = parseRamTypeperfHeader(spanishHeader);
      const row = '"12/13/2026 19:28:10.103","9991.0","9992.0","9993.0","1048576.0","1048576.0","1048576.0"';
      assert.equal(parseRamTypeperfRow(row, cols, new Set([1001, 1002])), null);
    });
  });

  describe("Linux telemetry helpers", () => {
    it("parses Pss kB from /proc/<pid>/smaps_rollup", () => {
      const sample = [
        "Rss:              245760 kB",
        "Pss:              112640 kB",
        "Pss_Dirty:         90000 kB",
        "Private_Dirty:     88000 kB",
      ].join("\n");
      assert.equal(parseLinuxSmapsRollupPssKB(sample), 112640);
      assert.equal(parseLinuxSmapsRollupPssKB("Rss: 100 kB"), null);
    });

    it("parses AMD/Intel DRM fdinfo engines and normalizes units to ns", () => {
      const amdSample = [
        "pos:\t0",
        "drm-driver:\tamdgpu",
        "drm-client-id:\t42",
        "drm-engine-gfx:\t50000000 ns",
        "drm-engine-dec:\t12000 us",
      ].join("\n");
      const parsed = parseLinuxDrmFdinfo(amdSample);
      assert.deepEqual(parsed, {
        clientId: "42",
        engines: { gfx: 50000000, dec: 12000000 },
      });

      const nonDrm = "pos:\t0\nflags:\t02000002\n";
      assert.equal(parseLinuxDrmFdinfo(nonDrm), null);
    });

    it("computes DRM GPU percentage across engine deltas and clamps 0..100", () => {
      const prev = { gfx: 1_000_000_000, dec: 500_000_000 };
      const curr = { gfx: 1_500_000_000, dec: 600_000_000 };
      // 0.5s gfx out of 2.0s elapsed = 25%
      assert.equal(computeLinuxDrmGpuPercent(prev, curr, 2_000_000_000), 25);
      // Clamped at 100
      assert.equal(computeLinuxDrmGpuPercent({ gfx: 0 }, { gfx: 5_000_000_000 }, 1_000_000_000), 100);
      assert.equal(computeLinuxDrmGpuPercent(null, curr, 1_000_000_000), 0);
    });

    it("parses nvidia-smi pmon lines and filters by app PIDs", () => {
      const allowed = new Set([4120, 4155]);
      assert.equal(parseNvidiaSmiPmonLine("# gpu   pid  type  sm  mem  enc  dec  command", allowed), null);
      assert.equal(parseNvidiaSmiPmonLine("    0   9999   G    30   12   -    -   firefox", allowed), null);
      assert.deepEqual(
        parseNvidiaSmiPmonLine("    0   4120   G    14    6   -   22   onicord", allowed),
        { pid: 4120, util: 22 }
      );
      assert.deepEqual(
        parseNvidiaSmiPmonLine("    0   4155   C     -    -   -    -   onicord", allowed),
        { pid: 4155, util: 0 }
      );
    });
  });
});
