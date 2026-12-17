// Runs inside headless WebKit. Compile the site's GLSL, not an approximation
// of the screen. Texture and soft rows are top-down, output is GL-bottom-up.
export function makePlateRenderer({ shader, seed }) {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
    if (!gl || gl.isContextLost()) throw Error("A working WebGL2 context is required to bake the riso plates");
    const vertex = "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }";
    function pass(define) {
        const program = gl.createProgram();
        for (const [type, body] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, "#define " + define + "\n" + shader]]) {
            const stage = gl.createShader(type);
            gl.shaderSource(stage, body);
            gl.compileShader(stage);
            if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(stage));
            gl.attachShader(program, stage);
        }
        gl.bindAttribLocation(program, 0, "p");
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        return (width, height, tone) => {
            gl.useProgram(program);
            const loc = key => gl.getUniformLocation(program, key);
            gl.uniform4f(loc("uSource"), 0, 0, width, height);
            gl.uniform4f(loc("uBox"), 0, 0, width, height);
            gl.uniform2f(loc("uOutput"), 0, height);
            gl.uniform2f(loc("uSoftOrigin"), -20, -20);
            gl.uniform1i(loc("uSoft"), 1);
            gl.uniform1f(loc("uSeed"), seed);
            gl.uniform1f(loc("uTone"), tone);
            return loc;
        };
    }
    const soft = pass("RISO_SOFT"), ink = pass("RISO_BAKE");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    function texture() {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }
    const blur = texture(), source = texture(), fbo = gl.createFramebuffer();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return (input, width, height, tone) => {
        canvas.width = width;
        canvas.height = height;
        const sw = Math.ceil(width / 4) + 10, sh = Math.ceil(height / 4) + 10;
        gl.bindTexture(gl.TEXTURE_2D, blur);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blur, 0);
        gl.bindTexture(gl.TEXTURE_2D, source);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
        gl.viewport(0, 0, sw, sh);
        soft(width, height, tone);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, blur);
        gl.activeTexture(gl.TEXTURE0);
        gl.viewport(0, 0, width, height);
        const loc = ink(width, height, tone);
        gl.uniform2f(loc("uSoftRes"), sw * 4, sh * 4);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error("Riso plate render failed");
        return canvas;
    };
}
