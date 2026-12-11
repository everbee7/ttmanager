// Hands the sound that is being listened to back to the page, a tenth of a second at a time.
class ListenProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 1600;
    this.buffer = new Float32Array(this.size);
    this.at = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let read = 0;
    while (read < channel.length) {
      const count = Math.min(channel.length - read, this.size - this.at);
      this.buffer.set(channel.subarray(read, read + count), this.at);
      this.at += count;
      read += count;
      if (this.at === this.size) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.size);
        this.at = 0;
      }
    }
    return true;
  }
}

registerProcessor("tt-listen", ListenProcessor);
