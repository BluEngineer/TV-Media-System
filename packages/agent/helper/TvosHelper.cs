// tvos-helper: small native companion for the agent, compiled with the .NET
// Framework csc.exe that ships with Windows (no SDK needed).
//
// Speaks JSON lines over stdin/stdout:
//   request  {"id":1,"cmd":"audio.list"}
//   reply    {"id":1,"ok":true,"data":...}   or {"id":1,"ok":false,"error":"..."}
//   event    {"event":"pad","dev":"...","kind":"dualsense","b":4096,"lx":0,"ly":0}
//
// Commands: ping, audio.list, audio.setDefault, audio.setVolume, audio.setMute,
//           dpapi.protect, dpapi.unprotect, hid.start, hid.stop
//
// `tvos-helper.exe loopback` is a separate mode: raw PCM of what the PC plays, on stdout.

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

namespace Tvos
{
    // ───────────────────────────── Core Audio COM interop ─────────────────────────────

    internal enum EDataFlow { eRender = 0, eCapture = 1, eAll = 2 }
    internal enum ERole { eConsole = 0, eMultimedia = 1, eCommunications = 2 }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorComObject { }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(EDataFlow dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(EDataFlow dataFlow, ERole role, out IMMDevice endpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int Item(int index, out IMMDevice device);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int stgmAccess, out IPropertyStore properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct PROPERTYKEY { public Guid fmtid; public int pid; }

    [StructLayout(LayoutKind.Explicit)]
    internal struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
        [FieldOffset(16)] public IntPtr pad;
    }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetAt(int prop, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        [PreserveSig] int Commit();
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out int count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    // Undocumented but stable since Windows 7: sets the default audio endpoint.
    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    internal class PolicyConfigClient { }

    [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat(string id, IntPtr format);
        [PreserveSig] int GetDeviceFormat(string id, bool def, IntPtr format);
        [PreserveSig] int ResetDeviceFormat(string id);
        [PreserveSig] int SetDeviceFormat(string id, IntPtr endpointFormat, IntPtr mixFormat);
        [PreserveSig] int GetProcessingPeriod(string id, bool def, IntPtr defaultPeriod, IntPtr minPeriod);
        [PreserveSig] int SetProcessingPeriod(string id, IntPtr period);
        [PreserveSig] int GetShareMode(string id, IntPtr mode);
        [PreserveSig] int SetShareMode(string id, IntPtr mode);
        [PreserveSig] int GetPropertyValue(string id, IntPtr key, IntPtr value);
        [PreserveSig] int SetPropertyValue(string id, IntPtr key, IntPtr value);
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, ERole role);
        [PreserveSig] int SetEndpointVisibility(string id, bool visible);
    }

    internal static class Audio
    {
        const int DEVICE_STATE_ACTIVE = 1;
        const int CLSCTX_ALL = 23;
        static Guid IID_IAudioEndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
        static PROPERTYKEY PKEY_Device_FriendlyName = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };

        [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT pvar);

        static IMMDeviceEnumerator Enumerator() { return (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject(); }

        static string FriendlyName(IMMDevice dev)
        {
            IPropertyStore store;
            if (dev.OpenPropertyStore(0, out store) != 0) return "";
            PROPVARIANT pv;
            var key = PKEY_Device_FriendlyName;
            if (store.GetValue(ref key, out pv) != 0) return "";
            string name = pv.vt == 31 ? Marshal.PtrToStringUni(pv.pointerValue) : "";
            PropVariantClear(ref pv);
            return name ?? "";
        }

        static IAudioEndpointVolume Volume(IMMDevice dev)
        {
            object o;
            var iid = IID_IAudioEndpointVolume;
            Marshal.ThrowExceptionForHR(dev.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o));
            return (IAudioEndpointVolume)o;
        }

        static IMMDevice Get(string id)
        {
            IMMDevice dev;
            Marshal.ThrowExceptionForHR(Enumerator().GetDevice(id, out dev));
            return dev;
        }

        public static List<Dictionary<string, object>> List()
        {
            var en = Enumerator();
            string defId = null;
            IMMDevice def;
            if (en.GetDefaultAudioEndpoint(EDataFlow.eRender, ERole.eMultimedia, out def) == 0) def.GetId(out defId);
            IMMDeviceCollection col;
            Marshal.ThrowExceptionForHR(en.EnumAudioEndpoints(EDataFlow.eRender, DEVICE_STATE_ACTIVE, out col));
            int count;
            col.GetCount(out count);
            var list = new List<Dictionary<string, object>>();
            for (int i = 0; i < count; i++)
            {
                IMMDevice dev;
                if (col.Item(i, out dev) != 0) continue;
                string id;
                dev.GetId(out id);
                float level = 0;
                bool muted = false;
                try { var vol = Volume(dev); vol.GetMasterVolumeLevelScalar(out level); vol.GetMute(out muted); } catch { }
                list.Add(new Dictionary<string, object> {
                    { "id", id }, { "name", FriendlyName(dev) }, { "isDefault", id == defId },
                    { "volume", (int)Math.Round(level * 100) }, { "muted", muted }
                });
            }
            return list;
        }

        public static void SetDefault(string id)
        {
            var pc = (IPolicyConfig)new PolicyConfigClient();
            Marshal.ThrowExceptionForHR(pc.SetDefaultEndpoint(id, ERole.eConsole));
            Marshal.ThrowExceptionForHR(pc.SetDefaultEndpoint(id, ERole.eMultimedia));
            Marshal.ThrowExceptionForHR(pc.SetDefaultEndpoint(id, ERole.eCommunications));
        }

        public static void SetVolume(string id, int volume)
        {
            var ctx = Guid.Empty;
            Marshal.ThrowExceptionForHR(Volume(Get(id)).SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, volume)) / 100f, ref ctx));
        }

        public static void SetMute(string id, bool mute)
        {
            var ctx = Guid.Empty;
            Marshal.ThrowExceptionForHR(Volume(Get(id)).SetMute(mute, ref ctx));
        }
    }

    // ───────────────────────────── Loopback capture ("Listen on phone") ─────────────────────────────
    // `tvos-helper.exe loopback` records what the default output plays (Windows' loopback mode, no
    // driver needed) and writes it to stdout as raw 16-bit stereo PCM at the device's rate. The first
    // stderr line gives the format: "rate=48000 channels=2". Ends when stdin closes or the device goes.

    [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }

    internal static class Loopback
    {
        const int AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
        static Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
        static Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
        static Guid SUBTYPE_FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");

        public static int Run()
        {
            var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            IMMDevice dev;
            Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(EDataFlow.eRender, ERole.eMultimedia, out dev));
            object o;
            var iid = IID_IAudioClient;
            Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
            var client = (IAudioClient)o;
            IntPtr fmt;
            Marshal.ThrowExceptionForHR(client.GetMixFormat(out fmt));
            int tag = (ushort)Marshal.ReadInt16(fmt, 0);
            int channels = Marshal.ReadInt16(fmt, 2);
            int rate = Marshal.ReadInt32(fmt, 4);
            int bits = Marshal.ReadInt16(fmt, 14);
            byte[] sub = new byte[16];
            if (tag == 0xFFFE) Marshal.Copy(new IntPtr(fmt.ToInt64() + 24), sub, 0, 16);
            bool isFloat = tag == 3 || (tag == 0xFFFE && new Guid(sub) == SUBTYPE_FLOAT);
            if (!(isFloat && bits == 32) && bits != 16) throw new NotSupportedException("mix format " + bits + "-bit");

            // 100 ms engine buffer; loopback is shared mode on the render endpoint.
            Marshal.ThrowExceptionForHR(client.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, 1000000, 0, fmt, IntPtr.Zero));
            object cs;
            var iidc = IID_IAudioCaptureClient;
            Marshal.ThrowExceptionForHR(client.GetService(ref iidc, out cs));
            var capture = (IAudioCaptureClient)cs;

            Console.Error.WriteLine("rate=" + rate + " channels=2");
            Console.Error.Flush();
            Stream output = Console.OpenStandardOutput();
            bool running = true;
            // The agent stops us by closing stdin.
            var watcher = new Thread(() => { try { while (Console.In.Read() >= 0) { } } catch { } running = false; });
            watcher.IsBackground = true;
            watcher.Start();

            Marshal.ThrowExceptionForHR(client.Start());
            float[] fbuf = new float[0];
            short[] sbuf = new short[0];
            byte[] outBuf = new byte[0];
            while (running)
            {
                Thread.Sleep(5);
                uint packet;
                while (running)
                {
                    int hr = capture.GetNextPacketSize(out packet);
                    if (hr != 0) { running = false; break; } // device gone: the agent restarts us
                    if (packet == 0) break;
                    IntPtr data;
                    uint frames, flags;
                    ulong devPos, qpc;
                    if (capture.GetBuffer(out data, out frames, out flags, out devPos, out qpc) != 0) { running = false; break; }
                    int samples = (int)frames * channels;
                    int n = (int)frames * 4;
                    if (outBuf.Length < n) outBuf = new byte[n];
                    bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0;
                    if (silent) Array.Clear(outBuf, 0, n);
                    else if (isFloat)
                    {
                        if (fbuf.Length < samples) fbuf = new float[samples];
                        Marshal.Copy(data, fbuf, 0, samples);
                        for (int f = 0; f < frames; f++)
                            for (int c = 0; c < 2; c++)
                            {
                                float s = fbuf[f * channels + Math.Min(c, channels - 1)];
                                int v = (int)Math.Round(Math.Max(-1f, Math.Min(1f, s)) * 32767f);
                                outBuf[(f * 2 + c) * 2] = (byte)(v & 0xff);
                                outBuf[(f * 2 + c) * 2 + 1] = (byte)((v >> 8) & 0xff);
                            }
                    }
                    else
                    {
                        if (sbuf.Length < samples) sbuf = new short[samples];
                        Marshal.Copy(data, sbuf, 0, samples);
                        for (int f = 0; f < frames; f++)
                            for (int c = 0; c < 2; c++)
                            {
                                short v = sbuf[f * channels + Math.Min(c, channels - 1)];
                                outBuf[(f * 2 + c) * 2] = (byte)(v & 0xff);
                                outBuf[(f * 2 + c) * 2 + 1] = (byte)((v >> 8) & 0xff);
                            }
                    }
                    capture.ReleaseBuffer(frames);
                    try { output.Write(outBuf, 0, n); output.Flush(); }
                    catch { running = false; }
                }
            }
            try { client.Stop(); } catch { }
            return 0;
        }
    }

    // ───────────────────────────── HID gamepads (DualSense / DualShock 4) ─────────────────────────────

    internal static class Hid
    {
        [StructLayout(LayoutKind.Sequential)]
        struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid InterfaceClassGuid; public int Flags; public IntPtr Reserved; }

        [StructLayout(LayoutKind.Sequential)]
        struct HIDD_ATTRIBUTES { public int Size; public ushort VendorID; public ushort ProductID; public ushort VersionNumber; }

        [DllImport("hid.dll")] static extern void HidD_GetHidGuid(out Guid guid);
        [DllImport("hid.dll")] static extern bool HidD_GetAttributes(SafeFileHandle h, ref HIDD_ATTRIBUTES attrs);
        [DllImport("hid.dll")] static extern bool HidD_GetPreparsedData(SafeFileHandle h, out IntPtr data);
        [DllImport("hid.dll")] static extern bool HidD_FreePreparsedData(IntPtr data);
        [DllImport("hid.dll")] static extern int HidP_GetCaps(IntPtr data, [Out] short[] caps);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevs(ref Guid guid, IntPtr enumerator, IntPtr hwnd, int flags);
        [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr devInfo, ref Guid guid, int index, ref SP_DEVICE_INTERFACE_DATA data);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int size, out int required, IntPtr devInfo);
        [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr sec, uint disposition, uint flags, IntPtr template);

        const ushort SONY = 0x054C;
        static readonly HashSet<ushort> DUALSENSE = new HashSet<ushort> { 0x0CE6, 0x0DF2 };
        static readonly HashSet<ushort> DS4 = new HashSet<ushort> { 0x05C4, 0x09CC, 0x0BA0 };

        // Logical button bits shared with the agent (src/services/controller.ts).
        public const int UP = 1, DOWN = 2, LEFT = 4, RIGHT = 8, A = 16, B = 32, X = 64, Y = 128,
            L1 = 256, R1 = 512, MENU = 1024, VIEW = 2048, HOME = 4096, TOUCH = 8192,
            S_UP = 1 << 16, S_DOWN = 1 << 17, S_LEFT = 1 << 18, S_RIGHT = 1 << 19;

        static readonly Dictionary<string, Thread> open = new Dictionary<string, Thread>();
        static volatile bool running;
        static Thread scanner;

        public static void Start()
        {
            if (running) return;
            running = true;
            scanner = new Thread(ScanLoop) { IsBackground = true, Name = "hid-scan" };
            scanner.Start();
        }

        public static void Stop() { running = false; }

        static void ScanLoop()
        {
            while (running)
            {
                try { Scan(); } catch (Exception e) { Program.Log("hid scan failed: " + e.Message); }
                Thread.Sleep(3000);
            }
        }

        static List<string> DevicePaths()
        {
            var paths = new List<string>();
            Guid guid;
            HidD_GetHidGuid(out guid);
            IntPtr set = SetupDiGetClassDevs(ref guid, IntPtr.Zero, IntPtr.Zero, 0x12); // PRESENT | DEVICEINTERFACE
            if (set == IntPtr.Zero || set == new IntPtr(-1)) return paths;
            try
            {
                var data = new SP_DEVICE_INTERFACE_DATA();
                data.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));
                for (int i = 0; SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref data); i++)
                {
                    int required;
                    SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out required, IntPtr.Zero);
                    IntPtr detail = Marshal.AllocHGlobal(required);
                    try
                    {
                        Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                        if (SetupDiGetDeviceInterfaceDetail(set, ref data, detail, required, out required, IntPtr.Zero))
                            paths.Add(Marshal.PtrToStringUni(new IntPtr(detail.ToInt64() + 4)));
                    }
                    finally { Marshal.FreeHGlobal(detail); }
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            return paths;
        }

        static void Scan()
        {
            foreach (var path in DevicePaths())
            {
                lock (open) { if (open.ContainsKey(path)) continue; }
                ushort pid;
                using (var probe = CreateFile(path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero))
                {
                    if (probe.IsInvalid) continue;
                    var attrs = new HIDD_ATTRIBUTES();
                    attrs.Size = Marshal.SizeOf(typeof(HIDD_ATTRIBUTES));
                    if (!HidD_GetAttributes(probe, ref attrs) || attrs.VendorID != SONY) continue;
                    pid = attrs.ProductID;
                }
                string kind = DUALSENSE.Contains(pid) ? "dualsense" : DS4.Contains(pid) ? "dualshock4" : null;
                if (kind == null) continue;
                var p = path;
                var t = new Thread(() => ReadLoop(p, kind)) { IsBackground = true, Name = "hid-" + kind };
                lock (open) open[path] = t;
                t.Start();
            }
        }

        static void ReadLoop(string path, string kind)
        {
            string dev = kind + ":" + (path.GetHashCode() & 0x7fffffff).ToString("x");
            try
            {
                using (var h = CreateFile(path, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero))
                {
                    if (h.IsInvalid) { Program.Log("hid open failed " + Marshal.GetLastWin32Error()); return; }
                    int reportLen = 64;
                    IntPtr pre;
                    if (HidD_GetPreparsedData(h, out pre))
                    {
                        var caps = new short[32];
                        HidP_GetCaps(pre, caps);
                        if (caps[2] > 0) reportLen = caps[2];
                        HidD_FreePreparsedData(pre);
                    }
                    bool usb = reportLen == 64;
                    Program.Event(new Dictionary<string, object> { { "event", "pad.connected" }, { "dev", dev }, { "kind", kind }, { "usb", usb } });
                    using (var fs = new FileStream(h, FileAccess.Read, reportLen, false))
                    {
                        var buf = new byte[reportLen];
                        int last = -1;
                        while (running)
                        {
                            int n = fs.Read(buf, 0, reportLen);
                            if (n <= 0) break;
                            int mask = Parse(kind, usb, buf, n);
                            if (mask < 0 || mask == last) continue;
                            last = mask;
                            Program.Event(new Dictionary<string, object> { { "event", "pad" }, { "dev", dev }, { "kind", kind }, { "b", mask } });
                        }
                    }
                }
            }
            catch (Exception e) { Program.Log("hid read ended: " + e.Message); }
            finally
            {
                lock (open) open.Remove(path);
                Program.Event(new Dictionary<string, object> { { "event", "pad.disconnected" }, { "dev", dev } });
            }
        }

        // Returns the logical button mask, or -1 for reports we don't understand.
        static int Parse(string kind, bool usb, byte[] b, int n)
        {
            int lx, ly, b0, b1, b2;
            if (kind == "dualsense")
            {
                if (b[0] == 0x01 && usb && n >= 11) { lx = b[1]; ly = b[2]; b0 = b[8]; b1 = b[9]; b2 = b[10]; }
                else if (b[0] == 0x31 && n >= 12) { lx = b[2]; ly = b[3]; b0 = b[9]; b1 = b[10]; b2 = b[11]; }
                else if (b[0] == 0x01 && n >= 8) { lx = b[1]; ly = b[2]; b0 = b[5]; b1 = b[6]; b2 = b[7]; }
                else return -1;
            }
            else
            {
                if (b[0] == 0x11 && n >= 10) { lx = b[3]; ly = b[4]; b0 = b[7]; b1 = b[8]; b2 = b[9]; }
                else if (b[0] == 0x01 && n >= 8) { lx = b[1]; ly = b[2]; b0 = b[5]; b1 = b[6]; b2 = b[7]; }
                else return -1;
            }
            int m = 0;
            switch (b0 & 0x0F)
            {
                case 0: m |= UP; break;
                case 1: m |= UP | RIGHT; break;
                case 2: m |= RIGHT; break;
                case 3: m |= DOWN | RIGHT; break;
                case 4: m |= DOWN; break;
                case 5: m |= DOWN | LEFT; break;
                case 6: m |= LEFT; break;
                case 7: m |= UP | LEFT; break;
            }
            if ((b0 & 0x10) != 0) m |= X;      // square
            if ((b0 & 0x20) != 0) m |= A;      // cross
            if ((b0 & 0x40) != 0) m |= B;      // circle
            if ((b0 & 0x80) != 0) m |= Y;      // triangle
            if ((b1 & 0x01) != 0) m |= L1;
            if ((b1 & 0x02) != 0) m |= R1;
            if ((b1 & 0x10) != 0) m |= VIEW;   // create / share
            if ((b1 & 0x20) != 0) m |= MENU;   // options
            if ((b2 & 0x01) != 0) m |= HOME;   // PS button
            if ((b2 & 0x02) != 0) m |= TOUCH;
            const int dead = 80; // of 128
            if (ly < 128 - dead) m |= S_UP; else if (ly > 128 + dead) m |= S_DOWN;
            if (lx < 128 - dead) m |= S_LEFT; else if (lx > 128 + dead) m |= S_RIGHT;
            return m;
        }
    }

    // ───────────────────────────── Program / protocol ─────────────────────────────

    internal static class Program
    {
        static readonly object outLock = new object();
        static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        static TextWriter stdout;

        public static void Write(object obj)
        {
            string line = json.Serialize(obj);
            lock (outLock) { stdout.WriteLine(line); stdout.Flush(); }
        }

        public static void Event(Dictionary<string, object> e) { Write(e); }

        public static void Log(string msg) { Write(new Dictionary<string, object> { { "event", "log" }, { "msg", msg } }); }

        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length > 0 && args[0] == "loopback") return Loopback.Run();
            stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = false };
            var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            Write(new Dictionary<string, object> { { "event", "ready" }, { "version", 1 } });
            string line;
            while ((line = stdin.ReadLine()) != null)
            {
                if (line.Trim().Length == 0) continue;
                object id = null;
                try
                {
                    var req = json.Deserialize<Dictionary<string, object>>(line);
                    req.TryGetValue("id", out id);
                    object data = Handle(req);
                    Write(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "data", data } });
                }
                catch (Exception e)
                {
                    Write(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } });
                }
            }
            Hid.Stop();
            return 0;
        }

        static string Str(Dictionary<string, object> r, string key)
        {
            object v;
            if (!r.TryGetValue(key, out v) || v == null) throw new ArgumentException("missing " + key);
            return Convert.ToString(v);
        }

        static object Handle(Dictionary<string, object> req)
        {
            string cmd = Str(req, "cmd");
            switch (cmd)
            {
                case "ping": return "pong";
                case "audio.list": return Audio.List();
                case "audio.setDefault": Audio.SetDefault(Str(req, "deviceId")); return null;
                case "audio.setVolume": Audio.SetVolume(Str(req, "deviceId"), Convert.ToInt32(req["volume"])); return null;
                case "audio.setMute": Audio.SetMute(Str(req, "deviceId"), Convert.ToBoolean(req["mute"])); return null;
                case "dpapi.protect":
                    return Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(Str(req, "text")), null, DataProtectionScope.CurrentUser));
                case "dpapi.unprotect":
                    return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(Str(req, "data")), null, DataProtectionScope.CurrentUser));
                case "hid.start": Hid.Start(); return null;
                case "hid.stop": Hid.Stop(); return null;
                default: throw new ArgumentException("unknown command " + cmd);
            }
        }
    }
}
