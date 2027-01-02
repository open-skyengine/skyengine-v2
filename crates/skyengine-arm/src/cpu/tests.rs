use super::*;
use crate::Permissions;

fn code_memory(instructions: &[u32]) -> GuestMemory {
    let bytes = instructions
        .iter()
        .flat_map(|instruction| instruction.to_le_bytes())
        .collect();
    let mut memory = GuestMemory::new();
    memory
        .map_bytes(
            GuestAddr(0x1000),
            bytes,
            Permissions::READ_EXECUTE,
            "test code",
        )
        .unwrap();
    memory
        .map(
            GuestAddr(0x2000),
            0x100,
            Permissions::READ_WRITE,
            "test stack",
        )
        .unwrap();
    memory
}

fn thumb_code_memory(instructions: &[u16]) -> GuestMemory {
    let bytes = instructions
        .iter()
        .flat_map(|instruction| instruction.to_le_bytes())
        .collect();
    let mut memory = GuestMemory::new();
    memory
        .map_bytes(
            GuestAddr(0x1000),
            bytes,
            Permissions::READ_EXECUTE,
            "Thumb test code",
        )
        .unwrap();
    memory
}

#[test]
fn data_processing_updates_flags_and_honors_conditions() {
    let mut memory = code_memory(&[
        0xe3a0_0001,
        0xe280_0002,
        0xe350_0003,
        0x03a0_1007,
        0x13a0_1009,
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    for _ in 0..5 {
        cpu.step(&mut memory).unwrap();
    }
    assert_eq!(cpu.register(0), 3);
    assert_eq!(cpu.register(1), 7);
    assert!(cpu.zero);
}

#[test]
fn block_transfer_round_trips_a_push_and_pop() {
    let mut memory = code_memory(&[0xe3a0_3012, 0xe92d_4008, 0xe3a0_3000, 0xe8bd_4008]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(13, 0x2100);
    cpu.set_register(14, 0x1234_5678);
    for _ in 0..4 {
        cpu.step(&mut memory).unwrap();
    }
    assert_eq!(cpu.register(3), 0x12);
    assert_eq!(cpu.register(14), 0x1234_5678);
    assert_eq!(cpu.register(13), 0x2100);
}

#[test]
fn long_multiply_supports_signed_results_and_accumulation() {
    let mut memory = code_memory(&[
        0xe0c1_c093, // smull r12, r1, r3, r0
        0xe0a5_4190, // umlal r4, r5, r0, r1
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(0, (-7_i32) as u32);
    cpu.set_register(3, 3);
    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(12), (-21_i32) as u32);
    assert_eq!(cpu.register(1), u32::MAX);

    cpu.set_register(0, u32::MAX);
    cpu.set_register(1, 2);
    cpu.set_register(4, 2);
    cpu.set_register(5, 1);
    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(4), 0);
    assert_eq!(cpu.register(5), 3);
}

#[test]
fn count_leading_zeros_writes_the_destination_and_keeps_flags() {
    let mut memory = code_memory(&[
        0xe150_0000, // cmp r0, r0
        0xe16f_6f12, // clz r6, r2
        0xe16f_2f12, // clz r2, r2
        0xe16f_1f13, // clz r1, r3
        0x116f_1f12, // clzne r1, r2
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(2, 0x0010_0000);
    for _ in 0..5 {
        cpu.step(&mut memory).unwrap();
    }
    assert_eq!(cpu.register(6), 11);
    assert_eq!(cpu.register(2), 11);
    assert_eq!(cpu.register(1), 32);
    assert!(cpu.zero);
    assert!(cpu.carry);
}

#[test]
fn cp15_cache_maintenance_is_a_no_op_and_other_coprocessor_writes_fault() {
    let mut memory = code_memory(&[
        0xe3a0_0000, // mov r0, #0
        0xee07_0f15, // mcr p15, 0, r0, c7, c5, 0 (invalidate I-cache)
        0xee07_0f9a, // mcr p15, 0, r0, c7, c10, 4 (drain write buffer)
        0xee01_0f10, // mcr p15, 0, r0, c1, c0, 0 (control register)
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    for _ in 0..3 {
        cpu.step(&mut memory).unwrap();
    }
    assert_eq!(cpu.pc(), GuestAddr(0x100c));
    assert_eq!(cpu.register(0), 0);

    assert!(matches!(
        cpu.step(&mut memory),
        Err(Error::ArmFault(message)) if message.contains("unsupported A32 instruction")
    ));
}

#[test]
fn signed_halfword_multiply_selects_each_half_and_accumulates() {
    let mut memory = code_memory(&[
        0xe160_0584, // smulbb r0, r4, r5
        0xe161_05c4, // smulbt r1, r4, r5
        0xe162_05a4, // smultb r2, r4, r5
        0xe163_05e4, // smultt r3, r4, r5
        0xe100_6584, // smlabb r0, r4, r5, r6
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(4, 0xfff9_fffd); // top = -7, bottom = -3
    cpu.set_register(5, 0xfffe_0004); // top = -2, bottom = 4
    cpu.set_register(6, 20);

    for _ in 0..5 {
        cpu.step(&mut memory).unwrap();
    }

    assert_eq!(cpu.register(0), 8);
    assert_eq!(cpu.register(1), 6);
    assert_eq!(cpu.register(2), (-28_i32) as u32);
    assert_eq!(cpu.register(3), 14);
}

#[test]
fn signed_halfword_multiply_executes_gms_icon_offset_instruction() {
    let mut memory = code_memory(&[0xe160_008c]); // smulbb r0, r12, r0
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(0, 22);
    cpu.set_register(12, 25);

    cpu.step(&mut memory).unwrap();

    assert_eq!(cpu.register(0), 550);
}

#[test]
fn thumb_arithmetic_and_conditional_branch_follow_pipeline_pc() {
    let mut memory = thumb_code_memory(&[
        0x2001, // movs r0, #1
        0x3002, // adds r0, #2
        0x2803, // cmp r0, #3
        0xd000, // beq to current PC + 4
        0x2109, // skipped
        0x2107, // movs r1, #7
    ]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1001);
    for _ in 0..5 {
        cpu.step(&mut memory).unwrap();
    }
    assert!(cpu.is_thumb());
    assert_eq!(cpu.register(0), 3);
    assert_eq!(cpu.register(1), 7);
    assert_eq!(cpu.pc(), GuestAddr(0x100c));
}

#[test]
fn legacy_null_data_accesses_are_narrow_and_opt_in() {
    let mut strict_memory = code_memory(&[0xe590_1000]); // ldr r1, [r0]
    let mut strict_cpu = ArmCpu::new();
    strict_cpu.set_pc(0x1000);
    assert!(matches!(
        strict_cpu.step(&mut strict_memory),
        Err(Error::ArmFault(message)) if message.contains("unmapped guest access")
    ));

    let mut legacy_memory = code_memory(&[
        0xe590_1000, // ldr r1, [r0]
        0xe580_2000, // str r2, [r0]
        0xe590_3000, // ldr r3, [r0]
        0xe5d0_4000, // ldrb r4, [r0]
    ]);
    let mut legacy_cpu = ArmCpu::new();
    legacy_cpu.allow_legacy_null_data_accesses();
    legacy_cpu.set_pc(0x1000);
    legacy_cpu.set_register(2, 0x1234_5678);
    for _ in 0..4 {
        legacy_cpu.step(&mut legacy_memory).unwrap();
    }
    assert_eq!(legacy_cpu.register(1), 0);
    assert_eq!(legacy_cpu.register(3), 0x1234_5678);
    assert_eq!(legacy_cpu.register(4), 0x78);
    assert!(!legacy_memory.is_mapped(GuestAddr(0), 4));

    let instructions = [
        0x5e40, // ldrsh r0, [r0, r1]
        0x2102, // movs r1, #2
        0x5e40, // ldrsh r0, [r0, r1]
        0x2104, // movs r1, #4
        0x5e40, // ldrsh r0, [r0, r1]
    ];
    let mut halfword_memory = thumb_code_memory(&instructions);
    let mut halfword_cpu = ArmCpu::new();
    halfword_cpu.allow_legacy_null_data_accesses();
    halfword_cpu.set_pc(0x1001);
    for _ in 0..instructions.len() {
        halfword_cpu.step(&mut halfword_memory).unwrap();
    }
    assert_eq!(halfword_cpu.register(0), 0);

    // gjxqy reads field 0x14 of a global object before its initializer runs.
    let mut field_memory = thumb_code_memory(&[0x6969]); // ldr r1, [r5, #0x14]
    let mut field_cpu = ArmCpu::new();
    field_cpu.allow_legacy_null_data_accesses();
    field_cpu.set_pc(0x1001);
    field_cpu.set_register(1, 0xdead_beef);
    field_cpu.set_register(5, 0);
    field_cpu.step(&mut field_memory).unwrap();
    assert_eq!(field_cpu.register(1), 0);
    assert!(!field_memory.is_mapped(GuestAddr(0x14), 4));

    for start in [LEGACY_NULL_DATA_LEN, LEGACY_NULL_DATA_LEN - 2] {
        let mut out_of_range_memory = code_memory(&[0xe590_1000]);
        let mut out_of_range_cpu = ArmCpu::new();
        out_of_range_cpu.allow_legacy_null_data_accesses();
        out_of_range_cpu.set_pc(0x1000);
        out_of_range_cpu.set_register(0, start);
        assert!(matches!(
            out_of_range_cpu.step(&mut out_of_range_memory),
            Err(Error::ArmFault(message)) if message.contains("unmapped guest access")
        ));
    }

    let mut protected_memory = code_memory(&[0xe590_1000]);
    protected_memory
        .map(
            GuestAddr(0),
            LEGACY_NULL_DATA_LEN as usize,
            Permissions::EXECUTE,
            "protected low data",
        )
        .unwrap();
    let mut protected_cpu = ArmCpu::new();
    protected_cpu.allow_legacy_null_data_accesses();
    protected_cpu.set_pc(0x1000);
    assert!(matches!(
        protected_cpu.step(&mut protected_memory),
        Err(Error::ArmFault(message)) if message.contains("permission fault")
    ));

    protected_cpu.set_pc(0x1000);
    protected_cpu.set_register(0, 0);
    let mut protected_store_memory = code_memory(&[0xe580_1000]); // str r1, [r0]
    protected_store_memory
        .map(
            GuestAddr(0),
            LEGACY_NULL_DATA_LEN as usize,
            Permissions::EXECUTE,
            "protected low data",
        )
        .unwrap();
    assert!(matches!(
        protected_cpu.step(&mut protected_store_memory),
        Err(Error::ArmFault(message)) if message.contains("permission fault")
    ));
}

#[test]
fn data_address_aliases_translate_scalar_and_multiple_data_accesses() {
    let mut memory = code_memory(&[0xe590_1000, 0xe580_2004, 0xe8b0_0006]);
    memory
        .map(
            GuestAddr(0x2000_3000),
            8,
            Permissions::READ_WRITE,
            "aliased data",
        )
        .unwrap();
    memory
        .write_u32(GuestAddr(0x2000_3000), 0x1122_3344)
        .unwrap();
    memory
        .write_u32(GuestAddr(0x2000_3004), 0x5566_7788)
        .unwrap();

    let mut cpu = ArmCpu::new();
    cpu.set_data_address_aliases(&[(GuestAddr(0x3000), GuestAddr(0x2000_3000), 8)])
        .unwrap();
    cpu.set_pc(0x1000);
    cpu.set_register(0, 0x3000);
    cpu.set_register(2, 0xaabb_ccdd);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(1), 0x1122_3344);
    cpu.step(&mut memory).unwrap();
    assert_eq!(
        memory.read_u32(GuestAddr(0x2000_3004)).unwrap(),
        0xaabb_ccdd
    );
    cpu.set_register(0, 0x3000);
    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(1), 0x1122_3344);
    assert_eq!(cpu.register(2), 0xaabb_ccdd);
    assert_eq!(cpu.register(0), 0x3008);
    assert!(!memory.is_mapped(GuestAddr(0x3000), 8));
}

#[test]
fn data_address_aliases_reject_overlapping_source_ranges() {
    let mut cpu = ArmCpu::new();
    let error = cpu
        .set_data_address_aliases(&[
            (GuestAddr(0x1000), GuestAddr(0x2000_1000), 8),
            (GuestAddr(0x1004), GuestAddr(0x2000_2000), 8),
        ])
        .unwrap_err();

    assert!(error.to_string().contains("aliases overlap"));
}

#[test]
fn read_only_data_alias_translates_reads_only_and_rejects_writes() {
    // 0: ldr r1, [r0], #4
    // 1: ldrh r2, [r0]
    // 2: ldrb r3, [r0, #2]
    // 3: str r1, [r0]
    let mut memory = code_memory(&[0xe490_1004, 0xe1d0_20b0, 0xe5d0_3002, 0xe580_1000]);
    memory
        .map(
            GuestAddr(0x2000_3000),
            8,
            Permissions::READ_WRITE,
            "aliased ro data",
        )
        .unwrap();
    memory
        .write_u32(GuestAddr(0x2000_3000), 0x1122_3344)
        .unwrap();
    memory
        .write_u32(GuestAddr(0x2000_3004), 0x5566_7788)
        .unwrap();

    let mut cpu = ArmCpu::new();
    assert!(
        cpu.set_read_only_data_alias(Some((GuestAddr(0x0008_0000), GuestAddr(0x2000_3000), 0)))
            .is_err()
    );
    cpu.set_read_only_data_alias(Some((GuestAddr(0x0008_0000), GuestAddr(0x2000_3000), 8)))
        .unwrap();
    cpu.set_pc(0x1000);
    cpu.set_register(0, 0x0008_0000);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(1), 0x1122_3344);
    assert_eq!(cpu.register(0), 0x0008_0004);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(2), 0x7788);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(3), 0x66);

    let write_error = cpu.step(&mut memory).unwrap_err();
    assert!(write_error.to_string().contains("unmapped guest access"));
    assert_eq!(
        memory.read_u32(GuestAddr(0x2000_3004)).unwrap(),
        0x5566_7788
    );

    cpu.set_read_only_data_alias(None).unwrap();
    cpu.set_pc(0x1000);
    cpu.set_register(0, 0x0008_0000);
    let read_error = cpu.step(&mut memory).unwrap_err();
    assert!(read_error.to_string().contains("unmapped guest access"));
}

#[test]
fn thumb_semihosting_character_write_validates_its_input() {
    let mut memory = thumb_code_memory(&[0xdfab, 0xdfab, 0xdf00]);
    memory
        .map(
            GuestAddr(0x2000),
            1,
            Permissions::READ_WRITE,
            "semihosting character",
        )
        .unwrap();
    memory.write_u8(GuestAddr(0x2000), b'x').unwrap();
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1001);
    cpu.set_register(0, 3);
    cpu.set_register(1, 0x2000);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.pc(), GuestAddr(0x1002));

    cpu.set_register(1, 0);
    assert!(matches!(cpu.step(&mut memory), Err(Error::ArmFault(_))));

    cpu.set_pc(0x1005);
    cpu.set_register(1, 0x2000);
    assert!(
        matches!(cpu.step(&mut memory), Err(Error::ArmFault(message)) if message.contains("unsupported Thumb-1 instruction"))
    );
}

#[test]
fn arm_semihosting_exit_is_reported_and_other_forms_still_fault() {
    let mut memory = code_memory(&[0xef12_3456, 0xef12_3455, 0xef12_3456]);
    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1000);
    cpu.set_register(0, 0x18);
    cpu.set_register(1, 0x0002_0026);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.take_semihosting_exit_reason(), Some(0x0002_0026));
    assert_eq!(cpu.take_semihosting_exit_reason(), None);

    assert!(matches!(
        cpu.step(&mut memory),
        Err(Error::ArmFault(message)) if message.contains("unsupported A32 instruction")
    ));

    cpu.set_register(0, 0x17);
    assert!(matches!(
        cpu.step(&mut memory),
        Err(Error::ArmFault(message)) if message.contains("unsupported A32 instruction")
    ));
}

#[test]
fn thumb_ldmia_preserves_a_loaded_base_register() {
    let mut memory = thumb_code_memory(&[
        0xca07, // ldmia r2!, {r0, r1, r2}
        0xca03, // ldmia r2!, {r0, r1}
    ]);
    memory
        .map(
            GuestAddr(0x2000),
            0x20,
            Permissions::READ_WRITE,
            "Thumb test data",
        )
        .unwrap();
    memory.write_u32(GuestAddr(0x2000), 0x1111_1111).unwrap();
    memory.write_u32(GuestAddr(0x2004), 0x2222_2222).unwrap();
    memory.write_u32(GuestAddr(0x2008), 0x200c).unwrap();
    memory.write_u32(GuestAddr(0x200c), 0x3333_3333).unwrap();
    memory.write_u32(GuestAddr(0x2010), 0x4444_4444).unwrap();

    let mut cpu = ArmCpu::new();
    cpu.set_pc(0x1001);
    cpu.set_register(2, 0x2000);
    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(0), 0x1111_1111);
    assert_eq!(cpu.register(1), 0x2222_2222);
    assert_eq!(cpu.register(2), 0x200c);

    cpu.step(&mut memory).unwrap();
    assert_eq!(cpu.register(0), 0x3333_3333);
    assert_eq!(cpu.register(1), 0x4444_4444);
    assert_eq!(cpu.register(2), 0x2014);
}
