use super::*;

fn read_bitmap_pixels(
    runtime: &ExtRuntime,
    address: GuestAddr,
    width: usize,
    height: usize,
) -> Vec<u16> {
    (0..width * height)
        .map(|index| {
            runtime
                .memory
                .read_u16(address.checked_add((index * 2) as u32).unwrap())
                .unwrap()
        })
        .collect()
}

#[test]
fn transformed_bitmap_copy_snapshots_overlapping_source_pixels() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let bitmap = runtime.allocate(16, 2).unwrap();
    for (index, color) in [1_u16, 2, 3, 4, 5, 6, 7, 8].into_iter().enumerate() {
        runtime
            .memory
            .write_u16(bitmap.checked_add((index * 2) as u32).unwrap(), color)
            .unwrap();
    }

    runtime
        .copy_transformed_bitmap(
            BitmapDescriptor {
                pixels: bitmap,
                width: 4,
                height: 2,
                x: 1,
                y: 0,
            },
            BitmapDescriptor {
                pixels: bitmap,
                width: 4,
                height: 2,
                x: 0,
                y: 0,
            },
            3,
            2,
            BitmapTransform {
                a: 256,
                b: 0,
                c: 0,
                d: 256,
                mode: 2,
            },
            0,
            0,
        )
        .unwrap();

    assert_eq!(
        read_bitmap_pixels(&runtime, bitmap, 4, 2),
        [1, 1, 2, 3, 5, 5, 6, 7]
    );
}

#[test]
fn bitmap_trap_accepts_a_linear_source_offset_at_the_stride_boundary() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let source = runtime.allocate(24 * 2, 2).unwrap();
    for (index, color) in (1_u16..=24).enumerate() {
        runtime
            .memory
            .write_u16(source.checked_add((index * 2) as u32).unwrap(), color)
            .unwrap();
    }
    let stack = runtime.allocate(24, 4).unwrap();
    for (index, value) in [2_u32, 2, 0, 4, 1, 4].into_iter().enumerate() {
        runtime
            .memory
            .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
            .unwrap();
    }

    let mut cpu = ArmCpu::new();
    cpu.set_register(0, source.0);
    cpu.set_register(1, 0);
    cpu.set_register(2, 0);
    cpu.set_register(3, 4);
    cpu.set_register(13, stack.0);
    runtime
        .dispatch(120, 0, &mut cpu, &mut StubServices)
        .unwrap();

    let first_row = read_bitmap_pixels(&runtime, SCREEN_BASE, 8, 1);
    let second_row = read_bitmap_pixels(&runtime, SCREEN_BASE.checked_add(8 * 2).unwrap(), 8, 1);
    assert_eq!(&first_row[..4], [9, 10, 11, 12]);
    assert_eq!(&second_row[..4], [13, 14, 15, 16]);
}

#[test]
fn bitmap_trap_mode_zero_ors_source_and_destination_pixels() {
    let mut runtime =
        ExtRuntime::new(2, 1, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    runtime.memory.write_u16(SCREEN_BASE, 0x00f0).unwrap();
    runtime
        .memory
        .write_u16(SCREEN_BASE.checked_add(2).unwrap(), 0x0f00)
        .unwrap();
    let source = runtime.allocate(4, 2).unwrap();
    runtime.memory.write_u16(source, 0x0f0f).unwrap();
    runtime
        .memory
        .write_u16(source.checked_add(2).unwrap(), 0xf000)
        .unwrap();
    let stack = runtime.allocate(24, 4).unwrap();
    for (index, value) in [1_u32, 0, 0, 0, 0, 2].into_iter().enumerate() {
        runtime
            .memory
            .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
            .unwrap();
    }
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, source.0);
    cpu.set_register(3, 2);
    cpu.set_register(13, stack.0);

    runtime
        .dispatch(120, 0, &mut cpu, &mut StubServices)
        .unwrap();

    assert_eq!(
        read_bitmap_pixels(&runtime, SCREEN_BASE, 2, 1),
        [0x0fff, 0xff00]
    );
}

#[test]
fn bitmap_trap_supports_all_mythroad_rop_modes() {
    struct RopCase {
        mode: u32,
        transparent: u16,
        source: [u16; 2],
        dest: [u16; 2],
        expected: [u16; 2],
    }

    let cases = [
        // mode 1: BM_XOR (src ^ dst)
        RopCase {
            mode: 1,
            transparent: 0,
            source: [0x0f0f, 0xf000],
            dest: [0x00f0, 0x0f00],
            expected: [0x0fff, 0xff00],
        },
        RopCase {
            mode: 1,
            transparent: 0,
            source: [0x0f0f, 0xf000],
            dest: [0x0fff, 0xff00],
            expected: [0x00f0, 0x0f00],
        },
        // mode 3: BM_NOT (!src)
        RopCase {
            mode: 3,
            transparent: 0,
            source: [0x0f0f, 0x0000],
            dest: [0x1234, 0x5678],
            expected: [!0x0f0f, !0x0000],
        },
        // mode 4: BM_MERGENOT (dst | !src)
        RopCase {
            mode: 4,
            transparent: 0,
            source: [0x0f0f, 0xff00],
            dest: [0x00f0, 0x0f00],
            expected: [0xf0f0 | 0x00f0, 0x00ff | 0x0f00],
        },
        // mode 5: BM_ANDNOT (dst & !src)
        RopCase {
            mode: 5,
            transparent: 0,
            source: [0x00ff, 0xf000],
            dest: [0x0fff, 0xffff],
            expected: [0x0f00, 0x0fff],
        },
        // mode 7: BM_AND (dst & src)
        RopCase {
            mode: 7,
            transparent: 0,
            source: [0x0ff0, 0xf00f],
            dest: [0x00ff, 0xff00],
            expected: [0x00f0, 0xf000],
        },
        // mode 9: BM_REVERSE (src != trans ? !src : dst)
        RopCase {
            mode: 9,
            transparent: 0x1234,
            source: [0x1234, 0x0f0f],
            dest: [0xaaaa, 0xbbbb],
            expected: [0xaaaa, !0x0f0f],
        },
    ];

    for case in cases {
        let mut runtime =
            ExtRuntime::new(2, 1, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
        runtime.memory.write_u16(SCREEN_BASE, case.dest[0]).unwrap();
        runtime
            .memory
            .write_u16(SCREEN_BASE.checked_add(2).unwrap(), case.dest[1])
            .unwrap();
        let source = runtime.allocate(4, 2).unwrap();
        runtime.memory.write_u16(source, case.source[0]).unwrap();
        runtime
            .memory
            .write_u16(source.checked_add(2).unwrap(), case.source[1])
            .unwrap();
        let stack = runtime.allocate(24, 4).unwrap();
        for (index, value) in [1_u32, case.mode, u32::from(case.transparent), 0, 0, 2]
            .into_iter()
            .enumerate()
        {
            runtime
                .memory
                .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
                .unwrap();
        }
        let mut cpu = ArmCpu::new();
        cpu.set_register(0, source.0);
        cpu.set_register(3, 2);
        cpu.set_register(13, stack.0);

        runtime
            .dispatch(120, 0, &mut cpu, &mut StubServices)
            .unwrap();

        assert_eq!(
            read_bitmap_pixels(&runtime, SCREEN_BASE, 2, 1),
            case.expected,
            "mode {} failed",
            case.mode
        );
    }

    let mut runtime =
        ExtRuntime::new(2, 1, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let source = runtime.allocate(4, 2).unwrap();
    let stack = runtime.allocate(24, 4).unwrap();
    for (index, value) in [1_u32, 10, 0, 0, 0, 2].into_iter().enumerate() {
        runtime
            .memory
            .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
            .unwrap();
    }
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, source.0);
    cpu.set_register(3, 2);
    cpu.set_register(13, stack.0);
    let error = runtime
        .dispatch(120, 0, &mut cpu, &mut StubServices)
        .unwrap_err();
    assert!(matches!(
        error,
        Error::Abi(message) if message.contains("unsupported bitmap drawing mode 10")
    ));
}

#[test]
fn bitmap_trap_draws_into_the_active_screen_buffer() {
    let mut runtime =
        ExtRuntime::new(2, 1, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let active_screen = runtime.allocate(4, 2).unwrap();
    runtime
        .memory
        .write_u32(data_slot_address(91), active_screen.0)
        .unwrap();
    let source = runtime.allocate(4, 2).unwrap();
    runtime.memory.write_u16(source, 0x1234).unwrap();
    runtime
        .memory
        .write_u16(source.checked_add(2).unwrap(), 0x5678)
        .unwrap();
    let stack = runtime.allocate(24, 4).unwrap();
    for (index, value) in [1_u32, 2, 0, 0, 0, 2].into_iter().enumerate() {
        runtime
            .memory
            .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
            .unwrap();
    }
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, source.0);
    cpu.set_register(3, 2);
    cpu.set_register(13, stack.0);

    runtime
        .dispatch(120, 0, &mut cpu, &mut StubServices)
        .unwrap();

    assert_eq!(
        read_bitmap_pixels(&runtime, active_screen, 2, 1),
        [0x1234, 0x5678]
    );
    assert_eq!(read_bitmap_pixels(&runtime, SCREEN_BASE, 2, 1), [0, 0]);
}

#[test]
fn rectangle_trap_draws_into_the_physical_screen_buffer() {
    let mut runtime =
        ExtRuntime::new(2, 1, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let active_screen = runtime.allocate(4, 2).unwrap();
    runtime
        .memory
        .write_u32(data_slot_address(91), active_screen.0)
        .unwrap();
    runtime.memory.write_u16(active_screen, 0xaaaa).unwrap();
    runtime
        .memory
        .write_u16(active_screen.checked_add(2).unwrap(), 0xaaaa)
        .unwrap();
    let stack = runtime.allocate(12, 4).unwrap();
    for (index, value) in [255_u32, 0, 0].into_iter().enumerate() {
        runtime
            .memory
            .write_u32(stack.checked_add((index * 4) as u32).unwrap(), value)
            .unwrap();
    }
    let mut cpu = ArmCpu::new();
    cpu.set_register(2, 2);
    cpu.set_register(3, 1);
    cpu.set_register(13, stack.0);

    runtime
        .dispatch(122, 0, &mut cpu, &mut StubServices)
        .unwrap();

    let red = Framebuffer::rgb565(255, 0, 0);
    assert_eq!(read_bitmap_pixels(&runtime, SCREEN_BASE, 2, 1), [red, red]);
    assert_eq!(
        read_bitmap_pixels(&runtime, active_screen, 2, 1),
        [0xaaaa, 0xaaaa]
    );
    assert_eq!(cpu.register(0), 0);
    assert_eq!(cpu.register(3), 0);
}

#[test]
fn screen_info_trap_fills_width_height_and_bit_depth() {
    let mut runtime =
        ExtRuntime::new(240, 320, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    // Guests zero the struct and then rely on every field; a stale `bit` of 0
    // makes their RGB packing return black.
    let info = runtime.allocate(16, 4).unwrap();
    for index in 0..4 {
        runtime
            .memory
            .write_u32(info.checked_add(index * 4).unwrap(), 0xdead_beef)
            .unwrap();
    }
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, info.0);

    runtime
        .dispatch(80, 0, &mut cpu, &mut StubServices)
        .unwrap();

    let fields: Vec<u32> = (0..4)
        .map(|index| {
            runtime
                .memory
                .read_u32(info.checked_add(index * 4).unwrap())
                .unwrap()
        })
        .collect();
    assert_eq!(fields, [240, 320, 16, 0xdead_beef]);
    assert_eq!(cpu.register(0), 0);
}

#[test]
fn screen_info_trap_reports_the_current_bit_depth_slot() {
    let mut runtime =
        ExtRuntime::new(240, 320, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    runtime.memory.write_u32(data_slot_address(94), 32).unwrap();
    let info = runtime.allocate(12, 4).unwrap();
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, info.0);

    runtime
        .dispatch(80, 0, &mut cpu, &mut StubServices)
        .unwrap();

    assert_eq!(
        runtime
            .memory
            .read_u32(info.checked_add(8).unwrap())
            .unwrap(),
        32
    );
}

#[test]
fn screen_info_trap_accepts_a_null_output() {
    let mut runtime =
        ExtRuntime::new(240, 320, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, 0);

    runtime
        .dispatch(80, 0, &mut cpu, &mut StubServices)
        .unwrap();

    assert_eq!(cpu.register(0), 0);
}

#[test]
fn strncmp_compares_a_bounded_prefix_without_requiring_a_nul() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let left = runtime.allocate(8, 1).unwrap();
    let right = runtime.allocate(8, 1).unwrap();
    runtime.memory.write(left, b"MRPleft!").unwrap();
    runtime.memory.write(right, b"MRQright").unwrap();

    let mut cpu = ArmCpu::new();
    cpu.set_register(0, left.0);
    cpu.set_register(1, right.0);
    cpu.set_register(2, 2);
    runtime.dispatch_libc(11, 0, &mut cpu).unwrap();
    assert_eq!(cpu.register(0), 0);

    cpu.set_register(0, left.0);
    cpu.set_register(1, right.0);
    cpu.set_register(2, 3);
    runtime.dispatch_libc(11, 0, &mut cpu).unwrap();
    assert_eq!(cpu.register(0) as i32, -1);
}

#[test]
fn sprintf_formats_atpcs_doubles_from_unaligned_argument_words() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let output = runtime.allocate(64, 1).unwrap();
    let format = runtime.allocate(32, 1).unwrap();
    let unit = runtime.allocate(4, 1).unwrap();
    let stack = runtime.allocate(16, 4).unwrap();
    runtime.memory.write(unit, b"K\0").unwrap();
    let mut cpu = ArmCpu::new();
    let mut sprintf = |runtime: &mut ExtRuntime, text: &[u8], words: &[u32]| {
        runtime.memory.write(format, text).unwrap();
        runtime
            .memory
            .write_u8(format.checked_add(text.len() as u32).unwrap(), 0)
            .unwrap();
        for (index, word) in words.iter().skip(2).enumerate() {
            runtime
                .memory
                .write_u32(stack.checked_add(index as u32 * 4).unwrap(), *word)
                .unwrap();
        }
        cpu.set_register(0, output.0);
        cpu.set_register(1, format.0);
        cpu.set_register(2, words[0]);
        cpu.set_register(3, words[1]);
        cpu.set_register(13, stack.0);
        runtime.dispatch_libc(17, 0, &mut cpu).unwrap();
        runtime
            .memory
            .read(output, cpu.register(0) as usize)
            .unwrap()
    };
    let words = |value: f64| [value.to_bits() as u32, (value.to_bits() >> 32) as u32];

    // RX管理器 formats file sizes as "%.2f%s" with the double in r2/r3.
    let [low, high] = words(97.4296875);
    assert_eq!(
        sprintf(&mut runtime, b"%.2f%s", &[low, high, unit.0]),
        b"97.43K"
    );
    // A preceding integer leaves the double split across r3 and the stack.
    assert_eq!(
        sprintf(&mut runtime, b"%d:%f", &[7, low, high]),
        b"7:97.429688"
    );
    let [low, high] = words(-1.5);
    assert_eq!(
        sprintf(&mut runtime, b"[%08.2f]", &[low, high]),
        b"[-0001.50]"
    );
    let [low, high] = words(2.0);
    assert_eq!(
        sprintf(&mut runtime, b"[%-6.1f]", &[low, high]),
        b"[2.0   ]"
    );
    assert_eq!(sprintf(&mut runtime, b"[%+.0f]", &[low, high]), b"[+2]");
    // Directories in tools such as 单机注册激活 pass NULL to "%s" for absent subtitles.
    assert_eq!(sprintf(&mut runtime, b"%s", &[0, 0]), b"");
    assert_eq!(sprintf(&mut runtime, b"[%s]", &[0, 0]), b"[]");
}

#[test]
fn platform_strlen_treats_a_null_optional_string_as_empty() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let mut cpu = ArmCpu::new();
    cpu.set_register(0, 0);

    runtime.dispatch_libc(15, 0, &mut cpu).unwrap();

    assert_eq!(cpu.register(0), 0);
}

#[test]
fn transformed_bitmap_copy_normalizes_a_quarter_turn() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let source = runtime.allocate(12, 2).unwrap();
    let destination = runtime.allocate(12, 2).unwrap();
    for (index, color) in [1_u16, 2, 3, 4, 5, 6].into_iter().enumerate() {
        runtime
            .memory
            .write_u16(source.checked_add((index * 2) as u32).unwrap(), color)
            .unwrap();
    }

    runtime
        .copy_transformed_bitmap(
            BitmapDescriptor {
                pixels: destination,
                width: 2,
                height: 3,
                x: 0,
                y: 0,
            },
            BitmapDescriptor {
                pixels: source,
                width: 3,
                height: 2,
                x: 0,
                y: 0,
            },
            3,
            2,
            BitmapTransform {
                a: 0,
                b: -256,
                c: 256,
                d: 0,
                mode: 2,
            },
            0,
            0,
        )
        .unwrap();

    assert_eq!(
        read_bitmap_pixels(&runtime, destination, 2, 3),
        [4, 1, 5, 2, 6, 3]
    );
}

#[test]
fn transformed_bitmap_trap_treats_r0_as_the_source() {
    let mut runtime =
        ExtRuntime::new(8, 8, b"test.mrp", b"start.mr", DEFAULT_HEAP_LEN as u32).unwrap();
    let source = runtime.allocate(4, 2).unwrap();
    let destination = runtime.allocate(4, 2).unwrap();
    runtime.memory.write_u16(source, 0x1234).unwrap();
    runtime
        .memory
        .write_u16(source.checked_add(2).unwrap(), 0xabcd)
        .unwrap();

    let source_descriptor = runtime.allocate(12, 4).unwrap();
    runtime
        .memory
        .write_u32(source_descriptor, source.0)
        .unwrap();
    runtime
        .memory
        .write_u16(source_descriptor.checked_add(4).unwrap(), 2)
        .unwrap();
    runtime
        .memory
        .write_u16(source_descriptor.checked_add(6).unwrap(), 1)
        .unwrap();

    let destination_descriptor = runtime.allocate(12, 4).unwrap();
    runtime
        .memory
        .write_u32(destination_descriptor, destination.0)
        .unwrap();
    runtime
        .memory
        .write_u16(destination_descriptor.checked_add(4).unwrap(), 2)
        .unwrap();
    runtime
        .memory
        .write_u16(destination_descriptor.checked_add(6).unwrap(), 1)
        .unwrap();

    let transform = runtime.allocate(10, 2).unwrap();
    runtime.memory.write_u16(transform, 256).unwrap();
    runtime
        .memory
        .write_u16(transform.checked_add(6).unwrap(), 256)
        .unwrap();
    runtime
        .memory
        .write_u16(transform.checked_add(8).unwrap(), 2)
        .unwrap();
    let stack = runtime.allocate(8, 4).unwrap();
    runtime.memory.write_u32(stack, transform.0).unwrap();

    let mut cpu = ArmCpu::new();
    cpu.set_register(0, source_descriptor.0);
    cpu.set_register(1, destination_descriptor.0);
    cpu.set_register(2, 2);
    cpu.set_register(3, 1);
    cpu.set_register(13, stack.0);
    runtime
        .dispatch(121, 0, &mut cpu, &mut StubServices)
        .unwrap();

    assert_eq!(
        read_bitmap_pixels(&runtime, destination, 2, 1),
        [0x1234, 0xabcd]
    );
}
