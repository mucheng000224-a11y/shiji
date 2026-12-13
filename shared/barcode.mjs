export function classifyBarcode(input){
 if(input===null||input===undefined)return {value:'',mode:'empty',checksumValid:null};
 if(typeof input!=='string')return {value:'',mode:'invalid',checksumValid:null};
 const value=input.trim();
 if(!value)return {value,mode:'empty',checksumValid:null};
 if(!/^[0-9]+$/.test(value))return {value,mode:'invalid',checksumValid:null};
 if(value.length===5)return {value,mode:'suffix',checksumValid:null};
 if(![8,12,13,14].includes(value.length))return {value,mode:'invalid',checksumValid:null};
 let sum=0;for(let i=value.length-2,weight=3;i>=0;i--,weight=4-weight)sum+=Number(value[i])*weight;
 return {value,mode:'exact',checksumValid:(10-sum%10)%10===Number(value.at(-1))};
}
