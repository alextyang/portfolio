// npm run bake:paper. Exercise the page shader itself; its offline branch
// exports position-only gain and film, before ink and the bare-paper mask.
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { webkit } from "playwright-core";
import { printFragment } from "../components/media/printFragment.ts";
import { PAPER_SEED } from "../components/print/riso.ts";

const browser = await webkit.launch();
try {
    const page = await browser.newPage();
    await mkdir("out/paper", {recursive:true});
    // Crossfade a short overlap in both axes. Adjacent samples across
    // the wrap really were adjacent in the shader, even for the mottle.
    const side = 512, overlap = 32;
    const extent = side + overlap;
    const encoded = await page.evaluate(({side, seed, source}) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = side;
        const gl = canvas.getContext("webgl2", { antialias:false });
        const prog = gl.createProgram();
        for (const [type,src] of [
            [gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 vUv; void main(){vUv=p;gl_Position=vec4(p*2.-1.,0.,1.);}"],
            [gl.FRAGMENT_SHADER,"#define PAGE_PRINT\n#define WRITE_GRAIN\n"+source],
        ]) {
            const stage = gl.createShader(type);
            gl.shaderSource(stage,src);
            gl.compileShader(stage);
            if (!gl.getShaderParameter(stage,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(stage));
            gl.attachShader(prog,stage);
        }
        gl.bindAttribLocation(prog,0,"p");
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
        gl.uniform1f(gl.getUniformLocation(prog,"uSeed"),seed);
        gl.uniform2f(gl.getUniformLocation(prog,"uGrid"),side,side);
        gl.disable(gl.DITHER);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        if (gl.isContextLost() || gl.getError()) throw Error("Bad paper bake");
        return canvas.toDataURL().split(",")[1];
    }, { side:extent, seed:PAPER_SEED, source:printFragment.replace("#include <colorspace_fragment>", "") });
    const factors = await sharp(Buffer.from(encoded,"base64")).removeAlpha().raw().toBuffer();
    const atlas = Buffer.alloc(2*side*side);
    // Preserve high-frequency variance in the overlap, not just its mean.
    const weights = i => i >= overlap ? [1,0] : [Math.sin(i/overlap*Math.PI/2),Math.cos(i/overlap*Math.PI/2)];
    for (let k=0;k<2;k++) {
        for (let y=0;y<side;y++) {
            const [c,d] = weights(y);
            for (let x=0;x<side;x++) {
                const [a,b] = weights(x);
                const at = (x,y) => factors[(y*extent+x)*3+k]-127.5;
                let value = a*c*at(x,y);
                if (b) value += b*c*at(x+side,y);
                if (d) value += a*d*at(x,y+side);
                if (b && d) value += b*d*at(x+side,y+side);
                atlas[(k*side+y)*side+x] = Math.max(0,Math.min(255,Math.round(value+127.5)));
            }
        }
    }
    const report = [];
    for (const quality of [25,45,65,85]) {
        const file = await sharp(atlas,{raw:{width:side,height:side*2,channels:1}})
            .webp({quality,effort:5}).toBuffer();
        const decoded = await sharp(file).greyscale().raw().toBuffer();
        const error = k => {
            let sum=0, peak=0;
            for(let i=k*side*side;i<(k+1)*side*side;i++) {
                const delta=Math.abs(atlas[i]-decoded[i])/(255*(k?3:8));
                sum+=delta*delta;
                peak=Math.max(peak,delta);
            }
            return { rms: Math.sqrt(sum)/side, peak };
        };
        report.push({ quality, bytes:file.length, gain:error(0), film:error(1) });
        if (quality===45) await writeFile("components/print/paper.webp",file);
    }
    console.log(report);
    await writeFile("out/paper/quality.json",JSON.stringify(report,null,2)+"\n");
} finally {
    await browser.close();
}

await import("./paper-tile.mjs");
