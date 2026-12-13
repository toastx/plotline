import { expectTypeOf, test } from 'vitest';
import type { Aspect, ChartSpec, Variant } from '@plotline/types';

test('the six variants and nothing from the old styles', () => {
    expectTypeOf<Variant>().toEqualTypeOf<'heat' | 'hairline' | 'report' | 'layers' | 'steps' | 'bench'>();
    expectTypeOf<'paper' | 'candle' | 'split'>().not.toExtend<Variant>();
    expectTypeOf<ChartSpec['variant']>().toEqualTypeOf<Variant>();
});

test('aspect has the three ratios and aside is optional', () => {
    expectTypeOf<Aspect>().toEqualTypeOf<'16:9' | '4:3' | '1:1'>();
    expectTypeOf<ChartSpec['aspect']>().toEqualTypeOf<Aspect>();
    expectTypeOf<ChartSpec['aside']>().toEqualTypeOf<string | undefined>();
});
