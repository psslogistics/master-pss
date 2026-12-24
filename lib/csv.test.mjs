import test from "node:test";
import assert from "node:assert/strict";
import {csvCell,csvRows} from "./csv.ts";
test("quoted CSV keeps commas, quotes and multiline user fields as one cell",()=>{
 assert.equal(csvRows([["Title","Detail"],["Name, Ltd",'He said "yes"\nNext line']]),'"Title","Detail"\r\n"Name, Ltd","He said ""yes""\nNext line"');
});
test("formula-shaped cells and leading control/whitespace are neutralized",()=>{
 for(const value of ["=1+1","+formula","-12","@test"," \t=1","\u0000@foo","\rplain","\tplain","\nplain"]){
  assert.equal(csvCell(value),'"\''+value+'"');
 }
 assert.equal(csvCell("Normal"),'"Normal"');assert.equal(csvCell(null),'""');
});
