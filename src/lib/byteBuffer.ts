/** A small growable big-endian byte buffer for the binary writers. */
export class ByteBuffer {
  data: Uint8Array;
  view: DataView;
  /** Bytes allocated so far (the logical length). */
  length = 0;

  constructor(initialCapacity = 1 << 16) {
    this.data = new Uint8Array(Math.max(16, initialCapacity));
    this.view = new DataView(this.data.buffer);
  }

  private ensure(total: number): void {
    if (total <= this.data.length) return;
    let capacity = this.data.length;
    while (capacity < total) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.data.subarray(0, this.length), 0);
    this.data = next;
    this.view = new DataView(next.buffer);
  }

  /** Pads with zeros until `length` is a multiple of `alignment`. Returns the new length. */
  align(alignment: number): number {
    const target = Math.ceil(this.length / alignment) * alignment;
    this.ensure(target);
    this.length = target;
    return target;
  }

  /** Reserves `size` zeroed bytes at the end (after aligning to `alignment`) and returns the offset. */
  alloc(size: number, alignment = 1): number {
    if (alignment > 1) this.align(alignment);
    const offset = this.length;
    this.ensure(offset + size);
    this.length = offset + size;
    return offset;
  }

  /** Like `alloc`, but places the block so that `offset + phase` is a multiple of `alignment`. */
  allocPhased(size: number, alignment: number, phase: number): number {
    let offset = Math.ceil((this.length + phase) / alignment) * alignment - phase;
    if (offset < this.length) offset += alignment;
    this.ensure(offset + size);
    this.length = offset + size;
    return offset;
  }

  u16(offset: number, value: number): void {
    this.view.setUint16(offset, value);
  }

  u32(offset: number, value: number): void {
    this.view.setUint32(offset, value >>> 0);
  }

  f32(offset: number, value: number): void {
    this.view.setFloat32(offset, value);
  }

  bytes(offset: number, source: Uint8Array): void {
    this.ensure(offset + source.length);
    this.data.set(source, offset);
  }
}
