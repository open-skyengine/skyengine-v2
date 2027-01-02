use super::stdlib::*;
use super::*;

struct LifecycleTestDisplay;

impl PlatformDisplay for LifecycleTestDisplay {
    fn present(&mut self, _framebuffer: &Framebuffer) -> Result<()> {
        Ok(())
    }

    fn poll_event(&mut self) -> Result<Option<crate::DisplayEvent>> {
        Ok(None)
    }

    fn wait_timeout(&mut self, _milliseconds: u32) {}
}

#[test]
fn v80_division_uses_integer_semantics_without_changing_v50() {
    assert!(
        arithmetic(
            MrProfile::V80,
            15,
            &Value::Number(2.0),
            &Value::Number(13.0),
        )
        .unwrap()
        .raw_equal(&Value::Number(0.0))
    );
    assert!(
        arithmetic(
            MrProfile::V80,
            15,
            &Value::Number(-15.0),
            &Value::Number(4.0),
        )
        .unwrap()
        .raw_equal(&Value::Number(-3.0))
    );
    assert!(
        arithmetic(
            MrProfile::V50,
            15,
            &Value::Number(2.0),
            &Value::Number(13.0),
        )
        .unwrap()
        .raw_equal(&Value::Number(2.0 / 13.0))
    );
}

#[test]
fn legacy_pcall_alias_is_registered_and_protects_native_calls() {
    let (mut vm, root, _) = immediate_restart_vm();
    assert!(vm.global(b"_pCall").raw_equal(&Value::Native("_pCall")));

    let result = vm
        .call_value(
            Value::Native("_pCall"),
            vec![Value::Native("error"), bytes(b"expected failure")],
            None,
            false,
        )
        .unwrap();
    let CallResult::Immediate(values) = result else {
        panic!("native protected call must return immediately");
    };
    assert!(values[0].raw_equal(&Value::Boolean(false)));
    assert!(
        values[1]
            .bytes()
            .is_some_and(|error| error.ends_with(b"expected failure"))
    );

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_network_close_is_registered_and_returns_success() {
    let (mut vm, root, _) = immediate_restart_vm();
    assert!(
        vm.global(b"_closeNet")
            .raw_equal(&Value::Native("_closeNet"))
    );

    let result = vm
        .call_value(Value::Native("_closeNet"), Vec::new(), None, false)
        .unwrap();
    let CallResult::Immediate(values) = result else {
        panic!("native network close must return immediately");
    };
    assert_eq!(values.len(), 1);
    assert_eq!(values[0].number(), Some(0.0));

    std::fs::remove_dir_all(root).unwrap();
}

fn lifecycle_test_root(label: &str) -> std::path::PathBuf {
    use std::time::{SystemTime, UNIX_EPOCH};

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!(
        "skyengine-lifecycle-{label}-{}-{nonce}",
        std::process::id()
    ))
}

fn immediate_self_restart_image() -> Vec<u8> {
    const MODULE_BASE: u32 = 0x1000_0000;
    const TRAP_BASE: u32 = 0xff00_0000;
    const LIFECYCLE_CALLBACK_DATA: u32 = 0x0100_1984;
    const APPLICATION_STATE_DATA: u32 = 0x0100_1980;

    let helper = MODULE_BASE + 40;
    let restart = MODULE_BASE + 84;
    let instructions = [
        0xe92d_4000, // entry: push {lr}
        0xe59f_000c, // ldr r0, [pc, #12] (helper)
        0xe3a0_1014, // mov r1, #20
        0xe59f_c008, // ldr ip, [pc, #8] (slot 25)
        0xe12f_ff3c, // blx ip
        0xe8bd_8000, // pop {pc}
        helper,
        TRAP_BASE + 25 * 4,
        0xe59f_0018, // helper: ldr r0, [pc, #24] (callback pointer)
        0xe59f_1018, // ldr r1, [pc, #24] ("restart")
        0xe580_1000, // str r1, [r0]
        0xe59f_0014, // ldr r0, [pc, #20] (application state)
        0xe3a0_1003, // mov r1, #3
        0xe580_1000, // str r1, [r0]
        0xe3a0_0000, // mov r0, #0
        0xe12f_ff1e, // bx lr
        LIFECYCLE_CALLBACK_DATA,
        restart,
        APPLICATION_STATE_DATA,
        u32::from_le_bytes(*b"rest"),
        u32::from_le_bytes(*b"art\0"),
    ];
    let mut image = b"MRPGCMAP".to_vec();
    image.extend(instructions.into_iter().flat_map(u32::to_le_bytes));
    image
}

fn failing_native_init_image() -> Vec<u8> {
    const TRAP_BASE: u32 = 0xff00_0000;
    let instructions = [
        0xe59f_c000, // ldr ip, [pc] (unsupported platform trap)
        0xe12f_ff3c, // blx ip
        TRAP_BASE + 21 * 4,
    ];
    let mut image = b"MRPGCMAP".to_vec();
    image.extend(instructions.into_iter().flat_map(u32::to_le_bytes));
    image
}

fn write_lifecycle_test_package(path: &std::path::Path, image: &[u8]) {
    const LIST_START: usize = 0xf0;
    const ENTRY: &[u8] = b"start.mr";
    let directory_len = 4 + ENTRY.len() + 1 + 12;
    let payload_start = LIST_START + directory_len;
    let mut package = vec![0_u8; payload_start + image.len()];
    let package_len = package.len() as u32;
    package[0..4].copy_from_slice(b"MRPG");
    package[4..8].copy_from_slice(&((payload_start - 8) as u32).to_le_bytes());
    package[8..12].copy_from_slice(&package_len.to_le_bytes());
    package[12..16].copy_from_slice(&(LIST_START as u32).to_le_bytes());
    package[0x10..0x18].copy_from_slice(b"self.mrp");
    package[LIST_START..LIST_START + 4].copy_from_slice(&((ENTRY.len() + 1) as u32).to_le_bytes());
    let name = LIST_START + 4;
    package[name..name + ENTRY.len()].copy_from_slice(ENTRY);
    let fields = name + ENTRY.len() + 1;
    package[fields..fields + 4].copy_from_slice(&(payload_start as u32).to_le_bytes());
    package[fields + 4..fields + 8].copy_from_slice(&(image.len() as u32).to_le_bytes());
    package[payload_start..].copy_from_slice(image);
    std::fs::write(path, package).unwrap();
}

fn immediate_restart_vm() -> (MrVm, std::path::PathBuf, std::path::PathBuf) {
    let root = lifecycle_test_root("immediate-restart");
    let mythroad = root.join("mythroad");
    std::fs::create_dir_all(&mythroad).unwrap();
    let package_path = mythroad.join("self.mrp");
    write_lifecycle_test_package(&package_path, &immediate_self_restart_image());
    let limits = ResourceLimits::default();
    let package = Arc::new(Package::open(&package_path, limits.clone()).unwrap());
    let vm = MrVm::new(
        package,
        Framebuffer::new(240, 320).unwrap(),
        Box::new(LifecycleTestDisplay),
        Box::new(crate::SilentAudio),
        MrHostConfig {
            work_dir: root.clone(),
            font: Arc::from(&b""[..]),
            memory_limit: 2 * 1024 * 1024,
            dns_mappings: Vec::<crate::DnsMapping>::new().into(),
            device_date: crate::DeviceDate::default(),
            wap_proxy_endpoint: None,
        },
        limits,
    );
    (vm, root, package_path)
}

#[test]
fn immediate_self_restart_commits_at_most_once_per_dispatch() {
    let (mut vm, root, _) = immediate_restart_vm();
    vm.run_entry(b"start.mr").unwrap();
    assert!(matches!(
        vm.host.lifecycle_request().unwrap(),
        Some(ExtLifecycleRequest::Restart { .. })
    ));

    assert_eq!(
        vm.process_lifecycle_request().unwrap(),
        LifecycleOutcome::Continue
    );
    assert!(matches!(
        vm.host.lifecycle_request().unwrap(),
        Some(ExtLifecycleRequest::Restart { .. })
    ));
    assert_eq!(
        vm.process_lifecycle_request().unwrap(),
        LifecycleOutcome::Continue
    );
    assert!(matches!(
        vm.host.lifecycle_request().unwrap(),
        Some(ExtLifecycleRequest::Restart { .. })
    ));

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_restart_preparation_acknowledges_the_request_and_keeps_the_old_app_runnable() {
    let (mut vm, root, package_path) = immediate_restart_vm();
    vm.run_entry(b"start.mr").unwrap();
    std::fs::remove_file(package_path).unwrap();

    assert!(matches!(
        vm.process_lifecycle_request(),
        Err(LifecycleError::BeforeCommit(_))
    ));
    assert_eq!(vm.host.lifecycle_request().unwrap(), None);
    vm.host.dispatch_native_event(1, 2, 3).unwrap();
    assert!(matches!(
        vm.host.lifecycle_request().unwrap(),
        Some(ExtLifecycleRequest::Restart { .. })
    ));

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_init_fault_after_restart_commit_is_terminal_for_the_lifecycle_dispatch() {
    let (mut vm, root, package_path) = immediate_restart_vm();
    vm.run_entry(b"start.mr").unwrap();
    write_lifecycle_test_package(&package_path, &failing_native_init_image());

    assert!(matches!(
        vm.process_lifecycle_request(),
        Err(LifecycleError::AfterCommit(_))
    ));
    assert_eq!(vm.host.lifecycle_request().unwrap(), None);

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn table_insert_shifts_sequence_values() {
    let table = Table::new();
    table.borrow_mut().set(Value::Number(1.0), bytes(b"a"));
    table.borrow_mut().set(Value::Number(2.0), bytes(b"c"));
    table_insert(&[Value::Table(table.clone()), Value::Number(2.0), bytes(b"b")]).unwrap();
    assert_eq!(table.borrow().sequence_len(), 3);
    assert!(
        table
            .borrow()
            .get(&Value::Number(2.0))
            .raw_equal(&bytes(b"b"))
    );
}

#[test]
fn native_number_supports_radix() {
    assert!(native_tonumber(&[bytes(b"7f"), Value::Number(16.0)]).raw_equal(&Value::Number(127.0)));
    assert!(matches!(
        native_tonumber(&[bytes(b"not-a-number")]),
        Value::Nil
    ));
}

#[test]
fn mythroad_string_conversion_matches_tostring() {
    assert!(native_tostring(&[]).raw_equal(&bytes(b"nil")));
    assert!(native_tostring(&[Value::Number(54_892_597.0)]).raw_equal(&bytes(b"54892597")));
    assert!(native_tostring(&[Value::Boolean(true)]).raw_equal(&bytes(b"true")));
}

#[test]
fn c_string_helpers_stop_at_nul() {
    let value = bytes(b"abc\0def");
    assert_eq!(
        string_clen(std::slice::from_ref(&value)).unwrap()[0].number(),
        Some(3.0)
    );
    assert!(string_cstr(&[value]).unwrap()[0].raw_equal(&bytes(b"abc")));
}

#[test]
fn mutable_string_update_uses_one_based_offsets() {
    let buffer = Value::Buffer(std::rc::Rc::new(std::cell::RefCell::new(vec![0; 5])));
    string_update(&[buffer.clone(), bytes(b"abc"), Value::Number(2.0)]).unwrap();
    assert_eq!(buffer.bytes().unwrap().as_ref(), b"\0abc\0");
}

#[test]
fn mutable_string_update_moves_an_exclusive_source_range_with_overlap() {
    let buffer = Value::Buffer(std::rc::Rc::new(std::cell::RefCell::new(
        b"0123456789".to_vec(),
    )));
    string_update(&[
        buffer.clone(),
        buffer.clone(),
        Value::Number(1.0),
        Value::Number(4.0),
        Value::Number(8.0),
    ])
    .unwrap();
    assert_eq!(buffer.bytes().unwrap().as_ref(), b"3456456789");

    let unchanged = buffer.bytes().unwrap();
    string_update(&[
        buffer.clone(),
        buffer.clone(),
        Value::Number(1.0),
        Value::Number(8.0),
        Value::Number(8.0),
    ])
    .unwrap();
    assert_eq!(buffer.bytes().unwrap().as_ref(), unchanged.as_ref());
}

#[test]
fn mutable_string_update_copies_a_source_suffix_with_destination_truncation() {
    let buffer = Value::Buffer(std::rc::Rc::new(std::cell::RefCell::new(vec![0; 4])));
    string_update(&[
        buffer.clone(),
        bytes(b"abcdef"),
        Value::Number(2.0),
        Value::Number(3.0),
    ])
    .unwrap();
    assert_eq!(buffer.bytes().unwrap().as_ref(), b"\0cde");
}

#[test]
fn empty_string_update_is_a_noop_after_network_cleanup() {
    string_update(&[
        bytes(b""),
        bytes(b""),
        Value::Number(1.0),
        Value::Number(4_814.0),
    ])
    .unwrap();
}

#[test]
fn pure_mr_file_objects_write_and_remove_work_files() {
    let (mut vm, root, _) = immediate_restart_vm();
    let Value::Table(sys) = vm.global(b"sys") else {
        panic!("sys must be a table");
    };
    assert!(
        sys.borrow()
            .get(&bytes(b"rm"))
            .raw_equal(&Value::Native("file_remove"))
    );

    let file = vm
        .call_native("file_open", &[bytes(b"applist.mrp"), Value::Number(10.0)])
        .unwrap()
        .remove(0);
    assert!(matches!(file, Value::Table(_)));
    let written = vm
        .call_native("file_write", &[file.clone(), bytes(b"MRPG\0")])
        .unwrap();
    assert_eq!(written[0].number(), Some(5.0));
    assert_eq!(
        vm.call_native("file_close", &[file]).unwrap()[0].number(),
        Some(0.0)
    );
    let path = root.join("mythroad/applist.mrp");
    assert_eq!(std::fs::read(&path).unwrap(), b"MRPG\0");

    let file = vm
        .call_native("file_open", &[bytes(b"applist.mrp"), Value::Number(1.0)])
        .unwrap()
        .remove(0);
    assert_eq!(
        vm.call_native(
            "file_seek",
            &[file.clone(), Value::Number(0.0), Value::Number(1.0)],
        )
        .unwrap()[0]
            .number(),
        Some(1.0)
    );
    assert!(
        vm.call_native("file_read", &[file.clone(), Value::Number(3.0)])
            .unwrap()[0]
            .raw_equal(&bytes(b"RPG"))
    );
    vm.call_native("file_close", &[file]).unwrap();
    assert_eq!(
        vm.call_native("file_remove", &[bytes(b"applist.mrp")])
            .unwrap()[0]
            .number(),
        Some(0.0)
    );
    assert!(!path.exists());

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn test_com_300_compiles_an_executable_network_callback() {
    let source = br#"print("code frame received")
def progress(data)
  p = tonumber(data)
  if p == nil then
    p = 0
  end
  if g_dialog then
    if g_dialog.update then
      g_dialog.update(g_dialog, nil, data .. "%", p)
    end
  end
  if win then
    if win.refresh then
      win.refresh()
    end
  end
end
cmd.progress = progress"#;
    let (mut vm, root, _) = immediate_restart_vm();
    let commands = Table::new();
    vm.set_global(b"cmd", Value::Table(commands.clone()))
        .unwrap();

    let compiled = vm
        .call_native(
            "TestCom1",
            &[
                Value::Number(300.0),
                Value::Bytes(Arc::from(source.as_slice())),
            ],
        )
        .unwrap()
        .remove(0);
    assert!(matches!(compiled, Value::Closure(_)));
    assert!(vm.global(b"_loads").raw_equal(&Value::Native("_loads")));
    let compiled = vm.call_native("_loads", &[compiled]).unwrap().remove(0);
    let CallResult::Pushed = vm.call_value(compiled, Vec::new(), None, false).unwrap() else {
        panic!("compiled source must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    assert!(matches!(
        commands.borrow().get(&bytes(b"progress")),
        Value::Closure(_)
    ));

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn text_network_callbacks_share_assigned_global_state() {
    let source = br#"dl_written = 0
def dl_file(data)
  dl_written = dl_written + data
end
cmd.file = dl_file"#;
    let (mut vm, root, _) = immediate_restart_vm();
    let commands = Table::new();
    vm.set_global(b"cmd", Value::Table(commands.clone()))
        .unwrap();

    let compiled = vm
        .call_native(
            "TestCom1",
            &[
                Value::Number(300.0),
                Value::Bytes(Arc::from(source.as_slice())),
            ],
        )
        .unwrap()
        .remove(0);
    let compiled = vm.call_native("_loads", &[compiled]).unwrap().remove(0);
    let CallResult::Pushed = vm.call_value(compiled, Vec::new(), None, false).unwrap() else {
        panic!("compiled source must execute as an MR frame");
    };
    vm.run_frames().unwrap();

    let callback = commands.borrow().get(&bytes(b"file"));
    let CallResult::Pushed = vm
        .call_value(callback.clone(), vec![Value::Number(17.0)], None, false)
        .unwrap()
    else {
        panic!("file callback must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    let CallResult::Pushed = vm
        .call_value(callback, vec![Value::Number(25.0)], None, false)
        .unwrap()
    else {
        panic!("file callback must execute as an MR frame");
    };
    vm.run_frames().unwrap();

    assert_eq!(vm.global(b"dl_written").number(), Some(42.0));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn load_pack_installs_a_text_entry_loader_until_the_handle_is_released() {
    let (mut vm, root, _) = immediate_restart_vm();
    let package_path = root.join("mythroad/applist.mrp");
    write_lifecycle_test_package(
        &package_path,
        br#"list = {{t = "APP", e = "talkcat", ic = 1}}"#,
    );

    let handle = vm
        .call_native("LoadPack", &[bytes(b"applist.mrp")])
        .unwrap()
        .remove(0);
    assert!(handle.raw_equal(&Value::Native("loaded_pack")));
    assert!(
        vm.global(b"loadfile")
            .raw_equal(&Value::Native("load_pack_file"))
    );
    let entry = vm
        .call_native("load_pack_file", &[bytes(b"start.mr")])
        .unwrap()
        .remove(0);
    let CallResult::Pushed = vm.call_value(entry, Vec::new(), None, false).unwrap() else {
        panic!("loaded text entry must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    let Value::Table(list) = vm.global(b"list") else {
        panic!("loaded entry must create the application list");
    };
    let Value::Table(application) = list.borrow().get(&Value::Number(1.0)) else {
        panic!("application list must contain the first record");
    };
    assert!(
        application
            .borrow()
            .get(&bytes(b"e"))
            .raw_equal(&bytes(b"talkcat"))
    );

    vm.call_native("LoadPack", &[handle]).unwrap();
    assert!(vm.global(b"loadfile").raw_equal(&Value::Nil));
    assert!(vm.host.read_loaded_pack(b"start.mr").is_err());

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn loadfile_compiles_a_package_entry_without_any_pack_installed() {
    // `shell.mr` is the wrapper entry Mythroad starts when it launches a package:
    // it reads `start.mr` through `loadfile` and calls the result. The global
    // used to exist only while a `LoadPack` handle was installed, so starting
    // such a package through `shell.mr` failed with "attempt to call nil".
    let root = lifecycle_test_root("loadfile-own-package");
    let mythroad = root.join("mythroad");
    std::fs::create_dir_all(&mythroad).unwrap();
    let package_path = mythroad.join("self.mrp");
    write_lifecycle_test_package(&package_path, br#"from_package = 42"#);
    let limits = ResourceLimits::default();
    let package = Arc::new(Package::open(&package_path, limits.clone()).unwrap());
    let mut vm = MrVm::new(
        package,
        Framebuffer::new(240, 320).unwrap(),
        Box::new(LifecycleTestDisplay),
        Box::new(crate::SilentAudio),
        MrHostConfig {
            work_dir: root.clone(),
            font: Arc::from(&b""[..]),
            memory_limit: 2 * 1024 * 1024,
            dns_mappings: Vec::<crate::DnsMapping>::new().into(),
            device_date: crate::DeviceDate::default(),
            wap_proxy_endpoint: None,
        },
        limits,
    );

    assert!(vm.global(b"loadfile").raw_equal(&Value::Native("loadfile")));

    let entry = vm
        .call_native("loadfile", &[bytes(b"start.mr")])
        .unwrap()
        .remove(0);
    let CallResult::Pushed = vm.call_value(entry, Vec::new(), None, false).unwrap() else {
        panic!("package entry must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    assert_eq!(vm.global(b"from_package").number(), Some(42.0));

    // A file the package does not contain yields nil so callers can branch on it.
    let missing = vm
        .call_native("loadfile", &[bytes(b"absent.mr")])
        .unwrap()
        .remove(0);
    assert!(missing.raw_equal(&Value::Nil));

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn loadfile_reads_an_installed_pack_instead_of_the_package() {
    let root = lifecycle_test_root("loadfile-installed-pack");
    let mythroad = root.join("mythroad");
    std::fs::create_dir_all(&mythroad).unwrap();
    let self_path = mythroad.join("self.mrp");
    write_lifecycle_test_package(&self_path, br#"from_self = 1"#);
    let pack_path = mythroad.join("applist.mrp");
    write_lifecycle_test_package(&pack_path, br#"from_pack = 1"#);
    let limits = ResourceLimits::default();
    let package = Arc::new(Package::open(&self_path, limits.clone()).unwrap());
    let mut vm = MrVm::new(
        package,
        Framebuffer::new(240, 320).unwrap(),
        Box::new(LifecycleTestDisplay),
        Box::new(crate::SilentAudio),
        MrHostConfig {
            work_dir: root.clone(),
            font: Arc::from(&b""[..]),
            memory_limit: 2 * 1024 * 1024,
            dns_mappings: Vec::<crate::DnsMapping>::new().into(),
            device_date: crate::DeviceDate::default(),
            wap_proxy_endpoint: None,
        },
        limits,
    );

    // Without a pack, `loadfile` resolves against the application's own package.
    let own = vm
        .call_native("loadfile", &[bytes(b"start.mr")])
        .unwrap()
        .remove(0);
    let CallResult::Pushed = vm.call_value(own, Vec::new(), None, false).unwrap() else {
        panic!("package entry must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    assert_eq!(vm.global(b"from_self").number(), Some(1.0));

    vm.call_native("LoadPack", &[bytes(b"applist.mrp")])
        .unwrap();
    assert!(
        vm.global(b"loadfile")
            .raw_equal(&Value::Native("load_pack_file"))
    );
    let entry = vm
        .call_native("loadfile", &[bytes(b"start.mr")])
        .unwrap()
        .remove(0);
    let CallResult::Pushed = vm.call_value(entry, Vec::new(), None, false).unwrap() else {
        panic!("pack entry must execute as an MR frame");
    };
    vm.run_frames().unwrap();
    assert_eq!(vm.global(b"from_pack").number(), Some(1.0));

    // Entries absent from the installed pack are not resolved from the package.
    let hidden = vm
        .call_native("load_pack_file", &[bytes(b"shell.mr")])
        .unwrap_err();
    assert!(matches!(hidden, crate::Error::EntryNotFound(_)));

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn sub_value_splits_numbers_and_byte_strings_into_little_endian_words() {
    let number_bits = 0x1122_3344_aabb_ccdd_u64;
    let number = string_sub_value(&[Value::Number(f64::from_bits(number_bits))]).unwrap();
    assert_eq!(number[0].number(), Some(0xaabb_ccdd_u32 as f64));
    assert_eq!(number[1].number(), Some(0x1122_3344_u32 as f64));

    let string = string_sub_value(&[bytes(b"unknow")]).unwrap();
    assert_eq!(string[0].number(), Some(0x6e6b_6e75_u32 as f64));
    assert_eq!(string[1].number(), Some(0x0000_776f_u32 as f64));
}

#[test]
fn work_paths_map_the_guest_c_drive_to_the_runtime_root() {
    let root = std::path::Path::new("device");
    assert_eq!(
        safe_work_path(root, b"C:/mythroad/system/font.uc2"),
        Some(PathBuf::from("device/mythroad/system/font.uc2"))
    );
    assert_eq!(
        safe_work_path(root, b"c:\\mythroad\\system\\font.uc2"),
        Some(PathBuf::from("device/mythroad/system/font.uc2"))
    );
    assert_eq!(
        safe_work_path(root, b"X:/mythroad/file"),
        Some(root.join("disk/x/mythroad/file"))
    );
    assert_eq!(
        safe_work_path(root, b"y:\\cache\\file"),
        Some(root.join("disk/y/cache/file"))
    );
    assert_eq!(
        safe_work_path(root, b"Z:/data/file"),
        Some(root.join("disk/z/data/file"))
    );
    assert_eq!(safe_work_path(root, b"D:/mythroad/file"), None);
    assert_eq!(safe_work_path(root, b"C:/../file"), None);
    assert_eq!(
        safe_work_path(root, b"C:/mythroad/\xd6\xd0\xce\xc4.mrp"),
        Some(PathBuf::from("device/mythroad/中文.mrp"))
    );
}

#[test]
fn draw_text_disp_up_exit_and_plat_ex_1204_aliases_work() {
    let root = lifecycle_test_root("mr-draw-text-aliases");
    let mythroad = root.join("mythroad");
    std::fs::create_dir_all(&mythroad).unwrap();
    let app_path = mythroad.join("app.mrp");
    write_lifecycle_test_package(&app_path, br#"ok = 1"#);
    let limits = ResourceLimits::default();
    let package = Arc::new(Package::open(&app_path, limits.clone()).unwrap());

    // Build a minimal UC2 font with a single lit pixel at (0, 0) for ASCII 'A' (0x41).
    let mut font = vec![0_u8; 0x42 * 32];
    font[0x41 * 32] = 0x80;

    let mut vm = MrVm::new(
        package,
        Framebuffer::new(64, 32).unwrap(),
        Box::new(LifecycleTestDisplay),
        Box::new(crate::SilentAudio),
        MrHostConfig {
            work_dir: root.clone(),
            font: Arc::from(font),
            memory_limit: 2 * 1024 * 1024,
            dns_mappings: Vec::<crate::DnsMapping>::new().into(),
            device_date: crate::DeviceDate::default(),
            wap_proxy_endpoint: None,
        },
        limits,
    );

    assert!(
        vm.global(b"_drawText")
            .raw_equal(&Value::Native("_drawText"))
    );
    assert!(vm.global(b"_dispUp").raw_equal(&Value::Native("_dispUp")));
    assert!(vm.global(b"_exit").raw_equal(&Value::Native("_exit")));

    // GBK _drawText draws at (4, 2)
    vm.call_native(
        "_drawText",
        &[
            bytes(b"A"),
            Value::Number(4.0),
            Value::Number(2.0),
            Value::Number(255.0),
            Value::Number(255.0),
            Value::Number(255.0),
        ],
    )
    .unwrap();
    assert_eq!(vm.framebuffer().pixels()[2 * 64 + 4], 0xffff);

    // UTF-16BE _drawText draws at (16, 2)
    vm.call_native(
        "_drawText",
        &[
            bytes(&[0x00, 0x41, 0x00, 0x00]),
            Value::Number(16.0),
            Value::Number(2.0),
            Value::Number(255.0),
            Value::Number(0.0),
            Value::Number(0.0),
            Value::Number(1.0),
        ],
    )
    .unwrap();
    assert_eq!(vm.framebuffer().pixels()[2 * 64 + 16], 0xf800);

    // _dispUp increments the framebuffer draw count
    assert_eq!(vm.framebuffer().draw_count(), 0);
    vm.call_native(
        "_dispUp",
        &[
            Value::Number(0.0),
            Value::Number(0.0),
            Value::Number(64.0),
            Value::Number(32.0),
        ],
    )
    .unwrap();
    assert_eq!(vm.framebuffer().draw_count(), 1);

    // _platEx(1204, "Y") returns the storage drive prefix and status 0; unsupported drives return -1
    let drive = vm
        .call_native("_platEx", &[Value::Number(1204.0), bytes(b"Y")])
        .unwrap();
    assert!(drive[0].raw_equal(&bytes(b"C:/mythroad/")));
    assert_eq!(drive[1].number(), Some(0.0));
    let invalid = vm
        .call_native("_platEx", &[Value::Number(1204.0), bytes(b"D")])
        .unwrap();
    assert!(invalid[0].raw_equal(&Value::Nil));
    assert_eq!(invalid[1].number(), Some(-1.0));

    // _exit requests application exit
    vm.call_native("_exit", &[]).unwrap();
    assert_eq!(
        vm.host.lifecycle_request().unwrap(),
        Some(ExtLifecycleRequest::Exit)
    );

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn phone_sys_sound_datetime_c2u_and_store_apis_work() {
    let root = lifecycle_test_root("mr-qqdsm-apis");
    let mythroad = root.join("mythroad");
    std::fs::create_dir_all(&mythroad).unwrap();
    let app_path = mythroad.join("app.mrp");
    write_lifecycle_test_package(&app_path, br#"ok = 1"#);
    let limits = ResourceLimits::default();
    let package = Arc::new(Package::open(&app_path, limits.clone()).unwrap());

    let mut vm = MrVm::new(
        package,
        Framebuffer::new(240, 320).unwrap(),
        Box::new(LifecycleTestDisplay),
        Box::new(crate::SilentAudio),
        MrHostConfig {
            work_dir: root.clone(),
            font: Arc::from(&[][..]),
            memory_limit: 2 * 1024 * 1024,
            dns_mappings: Vec::<crate::DnsMapping>::new().into(),
            device_date: crate::DeviceDate::with_time_of_day(2027, 1, 2, 11, 18, 11).unwrap(),
            wap_proxy_endpoint: None,
        },
        limits,
    );

    // phone.getNetID
    let Value::Table(phone) = vm.global(b"phone") else {
        panic!("phone global should be a table");
    };
    assert!(
        phone
            .borrow()
            .get(&bytes(b"getNetID"))
            .raw_equal(&Value::Native("phone_get_net_id"))
    );
    let net_id = vm.call_native("phone_get_net_id", &[]).unwrap();
    assert_eq!(net_id[0].number(), Some(0.0));

    // GetSysInfo includes font metrics
    let Value::Table(sysinfo) = vm.call_native("GetSysInfo", &[]).unwrap().remove(0) else {
        panic!("GetSysInfo should return a table");
    };
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"ScreenW")).number(),
        Some(240.0)
    );
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"ScreenH")).number(),
        Some(320.0)
    );
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"EnglishWidth")).number(),
        Some(8.0)
    );
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"EnglishHigh")).number(),
        Some(16.0)
    );
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"ChineseWidth")).number(),
        Some(16.0)
    );
    assert_eq!(
        sysinfo.borrow().get(&bytes(b"ChineseHigh")).number(),
        Some(16.0)
    );

    // sys.getInfo includes hsman/hstype/vmver/hsver
    let Value::Table(info) = vm.call_native("sys_get_info", &[]).unwrap().remove(0) else {
        panic!("sys.getInfo should return a table");
    };
    assert!(
        info.borrow()
            .get(&bytes(b"hsman"))
            .raw_equal(&bytes(b"SkyEng"))
    );
    assert!(
        info.borrow()
            .get(&bytes(b"hstype"))
            .raw_equal(&bytes(b"SE-V2"))
    );
    assert_eq!(info.borrow().get(&bytes(b"vmver")).number(), Some(2000.0));
    assert!(info.borrow().get(&bytes(b"hsver")).number().is_some());

    // sys.getFileInfo, sys.mkDir, sys.getFileLen
    assert_eq!(
        vm.call_native("sys_get_file_info", &[bytes(b"qqdsm")])
            .unwrap()[0]
            .number(),
        Some(8.0)
    );
    assert_eq!(
        vm.call_native("sys_mk_dir", &[bytes(b"qqdsm")]).unwrap()[0].number(),
        Some(0.0)
    );
    assert_eq!(
        vm.call_native("sys_get_file_info", &[bytes(b"qqdsm")])
            .unwrap()[0]
            .number(),
        Some(2.0)
    );
    std::fs::write(mythroad.join("qqdsm/data.bin"), b"12345").unwrap();
    assert_eq!(
        vm.call_native("sys_get_file_info", &[bytes(b"qqdsm/data.bin")])
            .unwrap()[0]
            .number(),
        Some(1.0)
    );
    assert_eq!(
        vm.call_native("sys_get_file_len", &[bytes(b"qqdsm/data.bin")])
            .unwrap()[0]
            .number(),
        Some(5.0)
    );

    // GetDatetime / sys.datetime
    let Value::Table(dt) = vm.call_native("GetDatetime", &[]).unwrap().remove(0) else {
        panic!("GetDatetime should return a table");
    };
    assert_eq!(dt.borrow().get(&bytes(b"year")).number(), Some(2027.0));
    assert_eq!(dt.borrow().get(&bytes(b"month")).number(), Some(1.0));
    assert_eq!(dt.borrow().get(&bytes(b"day")).number(), Some(2.0));
    assert_eq!(dt.borrow().get(&bytes(b"hour")).number(), Some(11.0));
    assert_eq!(dt.borrow().get(&bytes(b"min")).number(), Some(18.0));

    // c2u / charToUnicode (GBK -> NUL-terminated UTF-16BE)
    let encoded = vm.call_native("c2u", &[bytes(b"A\xd6\xd0")]).unwrap();
    assert!(encoded[0].raw_equal(&bytes(&[0x00, 0x41, 0x4e, 0x2d, 0x00, 0x00])));
    let alias = vm.call_native("charToUnicode", &[bytes(b"A")]).unwrap();
    assert!(alias[0].raw_equal(&bytes(&[0x00, 0x41, 0x00, 0x00])));

    // SoundSet / SoundPlay / SoundStop
    let sound_set = vm
        .call_native(
            "SoundSet",
            &[Value::Number(1.0), bytes(b"start.mr"), Value::Number(0.0)],
        )
        .unwrap();
    assert_eq!(sound_set[0].number(), Some(0.0));
    let sound_play = vm
        .call_native("SoundPlay", &[Value::Number(1.0), Value::Boolean(false)])
        .unwrap();
    assert_eq!(sound_play[0].number(), Some(0.0));
    let sound_stop = vm.call_native("SoundStop", &[]).unwrap();
    assert_eq!(sound_stop[0].number(), Some(0.0));
    let sound_unload = vm
        .call_native(
            "SoundSet",
            &[Value::Number(1.0), bytes(b"*"), Value::Number(0.0)],
        )
        .unwrap();
    assert_eq!(sound_unload[0].number(), Some(0.0));
    assert_eq!(
        vm.call_native("SoundPlay", &[Value::Number(1.0), Value::Boolean(false)])
            .unwrap()[0]
            .number(),
        Some(-1.0)
    );

    // BitmapLoad(id, "*", 0, 0, 0, 0, 0) unloads bitmap slot without failing on zero width
    vm.call_native(
        "BitmapLoad",
        &[
            Value::Number(1.0),
            bytes(b"*"),
            Value::Number(0.0),
            Value::Number(0.0),
            Value::Number(0.0),
            Value::Number(0.0),
            Value::Number(0.0),
        ],
    )
    .unwrap();

    // gui.e_create / gui.e_gettext / gui.e_release + host text/key routing
    let Value::Table(gui) = vm.global(b"gui") else {
        panic!("gui global should be a table");
    };
    assert!(
        gui.borrow()
            .get(&bytes(b"e_create"))
            .raw_equal(&Value::Native("gui_e_create"))
    );
    let handle = vm
        .call_native(
            "gui_e_create",
            &[
                bytes(&[0x00, 0x51, 0x00, 0x00]),
                bytes(&[0x00, 0x31, 0x00, 0x32, 0x00, 0x00]),
                Value::Number(1.0),
                Value::Number(10.0),
            ],
        )
        .unwrap()[0]
        .number()
        .unwrap();
    assert_eq!(vm.host.active_editor_text().as_deref(), Some("12"));
    assert_eq!(vm.host.route_text_input("123456").unwrap(), Some((6, 0, 0)));
    let text = vm
        .call_native("gui_e_gettext", &[Value::Number(handle)])
        .unwrap();
    assert!(text[0].raw_equal(&bytes(&[
        0x00, 0x31, 0x00, 0x32, 0x00, 0x33, 0x00, 0x34, 0x00, 0x35, 0x00, 0x36, 0x00, 0x00
    ])));
    assert_eq!(vm.host.route_key_event(18, true).unwrap(), Some((6, 1, 0)));
    assert_eq!(vm.host.route_key_event(18, false).unwrap(), None);
    vm.call_native("gui_e_release", &[Value::Number(handle)])
        .unwrap();
    assert_eq!(vm.host.active_editor_text(), None);

    // SendSms / Call / ConnectWAP accept bounded inputs without host side effects
    assert_eq!(
        vm.call_native(
            "SendSms",
            &[bytes(b"10661700"), bytes(b"814#S201"), Value::Number(0.0)]
        )
        .unwrap()[0]
            .number(),
        Some(0.0)
    );
    assert_eq!(
        vm.call_native("Call", &[bytes(b"1259088253058")]).unwrap()[0].number(),
        Some(0.0)
    );
    assert_eq!(
        vm.call_native("ConnectWAP", &[bytes(b"http://3g.qq.com/")])
            .unwrap()[0]
            .number(),
        Some(0.0)
    );

    // string.pack / string.unpack with >c16iiiii, >iip, >iibh
    let packed = vm
        .call_native(
            "pack",
            &[
                bytes(b">c4iip"),
                bytes(b"AB"),
                Value::Number(65536.0),
                Value::Number(3.0),
                bytes(b"xyz"),
            ],
        )
        .unwrap();
    let unpacked = vm
        .call_native("unpack", &[bytes(b">c4iip"), packed[0].clone()])
        .unwrap();
    assert!(unpacked[0].raw_equal(&bytes(b"AB\0\0")));
    assert_eq!(unpacked[1].number(), Some(65536.0));
    assert_eq!(unpacked[2].number(), Some(3.0));
    assert!(unpacked[3].raw_equal(&bytes(b"xyz")));

    let packed_bh = vm
        .call_native(
            "pack",
            &[bytes(b">bh"), Value::Number(-5.0), Value::Number(1024.0)],
        )
        .unwrap();
    let unpacked_bh = vm
        .call_native("unpack", &[bytes(b">bh"), packed_bh[0].clone()])
        .unwrap();
    assert_eq!(unpacked_bh[0].number(), Some(-5.0));
    assert_eq!(unpacked_bh[1].number(), Some(1024.0));

    // string.findex iterates matches like Lua 5.0 gfind
    let iter = vm
        .call_native("findex", &[bytes(b"qq=123,port=8000"), bytes(b"%d+")])
        .unwrap();
    let first = vm
        .call_native("string_findex_next", &[iter[1].clone()])
        .unwrap();
    let second = vm
        .call_native("string_findex_next", &[iter[1].clone()])
        .unwrap();
    let done = vm
        .call_native("string_findex_next", &[iter[1].clone()])
        .unwrap();
    assert!(first[0].raw_equal(&bytes(b"123")));
    assert!(second[0].raw_equal(&bytes(b"8000")));
    assert!(done[0].raw_equal(&Value::Nil));

    // V50 4-byte integer number chunk header loads cleanly
    let mut v50_i32_chunk = Vec::new();
    v50_i32_chunk.extend_from_slice(b"\x1bMRP");
    v50_i32_chunk.push(0x50);
    v50_i32_chunk.push(1);
    v50_i32_chunk.extend_from_slice(&[4, 4, 4, 6, 8, 9, 9, 4]);
    v50_i32_chunk.extend_from_slice(&31_415_926_i32.to_le_bytes());
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // source
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // line_defined
    v50_i32_chunk.extend_from_slice(&[0, 0, 0, 2]); // nups, nparams, is_vararg, max_stack
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // lines
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // locals
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // upvalue names
    v50_i32_chunk.extend_from_slice(&1_u32.to_le_bytes()); // 1 constant
    v50_i32_chunk.push(3); // number tag
    v50_i32_chunk.extend_from_slice(&42_i32.to_le_bytes());
    v50_i32_chunk.extend_from_slice(&0_u32.to_le_bytes()); // child protos
    v50_i32_chunk.extend_from_slice(&1_u32.to_le_bytes()); // 1 instruction: RETURN 0 1
    v50_i32_chunk.extend_from_slice(&((1_u32 << 15) | 27).to_le_bytes());
    let loaded_v50 = MrChunk::load(&v50_i32_chunk, &ResourceLimits::default()).unwrap();
    assert_eq!(loaded_v50.profile, MrProfile::V50);
    assert!(matches!(
        loaded_v50.root.constants[0],
        Constant::Number(value) if value == 42.0
    ));

    // _store.store / _store.load round-trip
    let original = Table::new();
    let nested = Table::new();
    nested
        .borrow_mut()
        .set(bytes(b"flag"), Value::Boolean(true));
    original.borrow_mut().set(bytes(b"num"), bytes(b"123456"));
    original
        .borrow_mut()
        .set(bytes(b"port"), Value::Number(8000.0));
    original
        .borrow_mut()
        .set(bytes(b"nested"), Value::Table(nested));
    let stored = vm
        .call_native("store_store", &[Value::Table(original)])
        .unwrap();
    let restored = Table::new();
    let loaded = vm
        .call_native(
            "store_load",
            &[Value::Table(restored.clone()), stored[0].clone()],
        )
        .unwrap();
    assert!(loaded[0].raw_equal(&Value::Table(restored.clone())));
    assert!(
        restored
            .borrow()
            .get(&bytes(b"num"))
            .raw_equal(&bytes(b"123456"))
    );
    assert_eq!(
        restored.borrow().get(&bytes(b"port")).number(),
        Some(8000.0)
    );
    let Value::Table(restored_nested) = restored.borrow().get(&bytes(b"nested")) else {
        panic!("nested table should be restored");
    };
    assert!(
        restored_nested
            .borrow()
            .get(&bytes(b"flag"))
            .raw_equal(&Value::Boolean(true))
    );

    std::fs::remove_dir_all(root).unwrap();
}
